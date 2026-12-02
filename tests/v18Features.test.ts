import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildCustomChallengeSharePayload,
  buildFriendRoomSharePayload,
  buildRedditPostPermalink,
  generateChallengeJoinCode,
  isForbiddenShareUrl,
  isMobileBrowserOutsideRedditApp,
  sanitizeRedditPermalink,
} from '../src/shared/shareLinks';
import { computeQwertyKeyStates, isKeyGuideAllowed } from '../src/shared/qwertyLayout';
import { generateSequence } from '../src/shared/sequences';
import { formatShareImageText } from '../src/client/utils/shareImage';

const kvStore = new Map<string, string>();
const kvExpiryMs = new Map<string, number>();
const hashStore = new Map<string, Record<string, string>>();
const zsetStore = new Map<string, Map<string, number>>();

vi.mock('@devvit/web/server', () => ({
  context: {
    appName: 'atoz-1v1',
    subredditName: 'atoz_1v1_dev',
  },
  reddit: {
    submitCustomPost: vi.fn(),
    submitComment: vi.fn(),
    getCurrentUsername: vi.fn(async () => 'uzkay2525'),
  },
  redis: {
    get: vi.fn(async (k: string) => kvStore.get(k) ?? null),
    set: vi.fn(async (k: string, v: string, opts?: { expiration?: Date }) => {
      kvStore.set(k, String(v));
      if (opts?.expiration) {
        kvExpiryMs.set(k, opts.expiration.getTime());
      }
      return 'OK';
    }),
    del: vi.fn(async (k: string) => {
      const existed = kvStore.delete(k) ? 1 : 0;
      kvExpiryMs.delete(k);
      hashStore.delete(k);
      zsetStore.delete(k);
      return existed;
    }),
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
        const sliced = sorted.slice(start, stop + 1);
        return sliced.map(([member, score]) => ({ member, score }));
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

describe('AtoZ v0.0.18 — Sections 1, 2 & 3: Reddit Permalink Share Links & Mobile Fallback', () => {
  it('blocks devvit.net, webview, and /r/_/s/ URLs and always builds full Reddit permalinks', () => {
    expect(
      isForbiddenShareUrl('https://atoz-1v1-l4erd5-0-0-17-webview.devvit.net/game.html?challenge=cc_1')
    ).toBe(true);
    expect(isForbiddenShareUrl('https://www.reddit.com/r/_/s/abc123')).toBe(true);
    expect(isForbiddenShareUrl('https://www.reddit.com/r/atoz_1v1_dev/comments/1abcde/')).toBe(false);

    expect(buildRedditPostPermalink('atoz_1v1_dev', 't3_1abcde')).toBe(
      'https://www.reddit.com/r/atoz_1v1_dev/comments/1abcde/'
    );
    expect(
      sanitizeRedditPermalink('https://atoz-1v1-0-0-17-webview.devvit.net/game.html')
    ).toBeNull();
  });

  it('produces challenge permalink when published and 6-char join-code fallback when LINK_FALLBACK', () => {
    const published = buildCustomChallengeSharePayload({
      title: 'u/uzkay2525 challenges you: Reverse Z→A',
      postId: 't3_xyz789',
      postUrl: 'https://www.reddit.com/r/atoz_1v1_dev/comments/xyz789/',
      subredditName: 'atoz_1v1_dev',
      mainPostUrl: 'https://www.reddit.com/r/atoz_1v1_dev/comments/main01/',
      joinCode: 'K7QX2M',
      ruleLabel: 'Reverse Z→A',
      hostUsername: 'uzkay2525',
      hostTimeMs: 9420,
      timeLeftLabel: '23h left',
    });

    expect(published.isPostPermalink).toBe(true);
    expect(published.url).toBe('https://www.reddit.com/r/atoz_1v1_dev/comments/xyz789/');
    expect(published.copyLink).toBe('https://www.reddit.com/r/atoz_1v1_dev/comments/xyz789/');
    expect(published.text).toContain('Reverse Z→A');
    expect(published.text).toContain('9.420s');
    expect(published.text).toContain('23h left');
    expect(published.text).toContain('Best in the Reddit app');
    expect(published.fullShareText.toLowerCase()).not.toContain('devvit.net');
    expect(published.fullShareText.toLowerCase()).not.toContain('webview');
    expect(published.fullShareText).not.toContain('/r/_/s/');

    // LINK_FALLBACK (postId === null, postUrl === null)
    const fallback = buildCustomChallengeSharePayload({
      title: 'u/uzkay2525 challenges you: Classic A→Z',
      postId: null,
      postUrl: null,
      subredditName: 'atoz_1v1_dev',
      mainPostUrl: 'https://www.reddit.com/r/atoz_1v1_dev/comments/main01/',
      joinCode: 'K7QX2M',
      ruleLabel: 'Classic A→Z',
      hostUsername: 'uzkay2525',
      hostTimeMs: 8750,
      timeLeftLabel: '24h left',
    });

    expect(fallback.isPostPermalink).toBe(false);
    expect(fallback.url).toBe('https://www.reddit.com/r/atoz_1v1_dev/comments/main01/');
    expect(fallback.text).toContain('Join my AtoZ challenge: code K7QX2M');
    expect(fallback.text).toContain('Best in the Reddit app');
    expect(fallback.copyLink).toContain('Join my AtoZ challenge: code K7QX2M');
    expect(fallback.copyLink.toLowerCase()).not.toContain('devvit.net');
    expect(fallback.copyLink.toLowerCase()).not.toContain('webview');
  });

  it('never leaks devvit.net or webview URLs from friend invite or result image share text', () => {
    const friend = buildFriendRoomSharePayload({
      code: 'AB12C',
      todayPostUrl: 'https://atoz-1v1-webview.devvit.net/game.html?room=AB12C',
      subredditName: 'atoz_1v1_dev',
    });
    expect(friend.url).toBe('https://www.reddit.com/r/atoz_1v1_dev/');
    expect(friend.copyLink).toContain('AB12C');
    expect(friend.copyLink).toContain('Best in the Reddit app');
    expect(friend.copyLink.toLowerCase()).not.toContain('devvit.net');

    const imgText = formatShareImageText({
      kind: 'result',
      title: 'Classic A→Z',
      headline: '8.500s',
      primaryStat: '99% acc',
      username: 'uzkay2525',
      subredditName: 'atoz_1v1_dev',
      postUrl: 'https://atoz-1v1-webview.devvit.net/game.html',
      shareText: 'I raced AtoZ in 8.500s!',
    });
    expect(imgText).toContain('https://www.reddit.com/r/atoz_1v1_dev/');
    expect(imgText).toContain('Best in the Reddit app');
    expect(imgText.toLowerCase()).not.toContain('devvit.net');
    expect(imgText.toLowerCase()).not.toContain('webview');
  });

  it('generates valid 6-char join codes and detects mobile browsers outside the Reddit app', () => {
    const code = generateChallengeJoinCode('cc_test_seed');
    expect(code).toMatch(/^[A-Z0-9]{6}$/);

    // Mobile Safari on Shreddit web (reddit.com) -> true
    expect(
      isMobileBrowserOutsideRedditApp({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        bridgeClientCode: 3,
        hasShredditVersion: true,
      })
    ).toBe(true);
    // Android Chrome on Shreddit web (reddit.com) -> true
    expect(
      isMobileBrowserOutsideRedditApp({
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36',
        bridgeClientCode: 3,
        hasShredditVersion: true,
      })
    ).toBe(true);
    // Mobile UA alone without Devvit web confirmation -> false (cannot tell -> hide)
    expect(
      isMobileBrowserOutsideRedditApp(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36'
      )
    ).toBe(false);
    // Reddit iOS app -> false
    expect(
      isMobileBrowserOutsideRedditApp({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Reddit/Version 2025.10.0',
        devvitClientName: 'IOS',
        bridgeClientCode: 2,
      })
    ).toBe(false);
    // Desktop Chrome -> false
    expect(
      isMobileBrowserOutsideRedditApp({
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        bridgeClientCode: 3,
        hasShredditVersion: true,
      })
    ).toBe(false);
  });
});

describe('AtoZ v0.0.18 — Section 4: Keyboard Guide Removed From All Scored Modes', () => {
  it('never enables key guide in any scored mode even if practiceKeyGuideEnabled is true', () => {
    // Scored Solo, Daily, 1v1, Twist, Cup, Custom, Ghost -> isPracticeMode === false
    expect(isKeyGuideAllowed({ isPracticeMode: false, practiceKeyGuideEnabled: false })).toBe(false);
    expect(isKeyGuideAllowed({ isPracticeMode: false, practiceKeyGuideEnabled: true })).toBe(false);

    // Practice mode with setting off (default) -> false
    expect(isKeyGuideAllowed({ isPracticeMode: true, practiceKeyGuideEnabled: false })).toBe(false);

    // Practice mode with setting explicitly enabled -> true
    expect(isKeyGuideAllowed({ isPracticeMode: true, practiceKeyGuideEnabled: true })).toBe(true);
  });

  it('never returns active, next, or done states on any scored run (classic or reverse)', () => {
    for (const mode of ['classic', 'reverse'] as const) {
      const seq = generateSequence(mode);
      const states = computeQwertyKeyStates({
        sequence: seq,
        cursor: 5,
        active: true,
        running: true,
        stunned: false,
        recentHitLetter: seq[4],
        showKeyGuide: false,
      });

      for (const [, state] of states.entries()) {
        expect(state).not.toBe('active');
        expect(state).not.toBe('next');
        expect(state).not.toBe('done');
      }
      expect(states.get(seq[4]!)).toBe('just-hit');
      expect(states.get(seq[5]!)).toBe('idle');
    }
  });
});

describe('AtoZ v0.0.18 — Sections 5, 6 & 7: Daily Challenge Limit, My Challenges & Host Close', () => {
  beforeEach(() => {
    kvStore.clear();
    kvExpiryMs.clear();
    hashStore.clear();
    zsetStore.clear();
  });

  it('uses challengeLimit:{userId}:{dayKey}: 1 created does NOT hit limit, abandoned awaiting-host does NOT count, 3 allowed, 4th blocked, next day resets', async () => {
    const {
      createCustomChallenge,
      getRemainingCustomChallengeQuota,
      recordHostCustomFinish,
    } = await import('../src/server/core/customChallengeStore');
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    const host = {
      userId: 't2_host1',
      username: 'uzkay2525',
      snoovatarUrl: null,
      countryCode: 'US',
    };
    const day1 = '2026-12-01';
    const day2 = '2026-12-02';
    const baseNow = Date.UTC(2026, 11, 1, 12, 0, 0);

    // Starts at 3 remaining
    expect(await getRemainingCustomChallengeQuota(host.userId, day1)).toBe(3);

    // Abandoned awaiting-host draft MUST NOT consume quota!
    const draft = await createCustomChallenge({
      host,
      dayKey: day1,
      mode: 'ghost',
      ruleId: 'classic',
      playerLimit: 10,
      durationMs: 24 * 3600_000,
      approveJoiners: false,
      usePbGhost: false,
      skipGhost: false,
      nowMs: baseNow,
    });
    expect(draft.ok).toBe(true);
    if (draft.ok) {
      expect(draft.challenge.status).toBe('awaiting-host');
      expect(draft.remainingDailyQuota).toBe(3);
    }
    expect(await getRemainingCustomChallengeQuota(host.userId, day1)).toBe(3);

    // Completing the draft opens it and consumes 1 slot -> 2 left (limit NOT hit!)
    if (draft.ok) {
      const opened = await recordHostCustomFinish({
        challengeId: draft.challenge.id,
        hostProfile: host,
        timeMs: 9200,
        accuracyPct: 100,
        keyLog: [],
        dayKey: day1,
        nowMs: baseNow + 10_000,
      });
      expect(opened).not.toBeNull();
      expect(opened!.status).toBe('open');
    }
    expect(kvStore.get(REDIS_KEYS.challengeLimit(host.userId, day1))).toBe('1');
    expect(await getRemainingCustomChallengeQuota(host.userId, day1)).toBe(2);

    // Create #2 and #3 (Live with skipGhost opens immediately and counts once)
    const c2 = await createCustomChallenge({
      host,
      dayKey: day1,
      mode: 'live',
      ruleId: 'reverse',
      playerLimit: 5,
      durationMs: 24 * 3600_000,
      approveJoiners: false,
      skipGhost: true,
      nowMs: baseNow + 20_000,
    });
    expect(c2.ok).toBe(true);
    expect(await getRemainingCustomChallengeQuota(host.userId, day1)).toBe(1);

    const c3 = await createCustomChallenge({
      host,
      dayKey: day1,
      mode: 'live',
      ruleId: 'skip',
      playerLimit: 5,
      durationMs: 24 * 3600_000,
      approveJoiners: false,
      skipGhost: true,
      nowMs: baseNow + 30_000,
    });
    expect(c3.ok).toBe(true);
    expect(await getRemainingCustomChallengeQuota(host.userId, day1)).toBe(0);

    // 4th on same day MUST be blocked
    const c4 = await createCustomChallenge({
      host,
      dayKey: day1,
      mode: 'live',
      ruleId: 'classic',
      playerLimit: 5,
      durationMs: 24 * 3600_000,
      approveJoiners: false,
      skipGhost: true,
      nowMs: baseNow + 40_000,
    });
    expect(c4.ok).toBe(false);

    // Next UTC day resets cleanly to 3 remaining
    expect(await getRemainingCustomChallengeQuota(host.userId, day2)).toBe(3);
    const nextDayChallenge = await createCustomChallenge({
      host,
      dayKey: day2,
      mode: 'live',
      ruleId: 'classic',
      playerLimit: 5,
      durationMs: 24 * 3600_000,
      approveJoiners: false,
      skipGhost: true,
      nowMs: baseNow + 86_400_000,
    });
    expect(nextDayChallenge.ok).toBe(true);
    expect(await getRemainingCustomChallengeQuota(host.userId, day2)).toBe(2);
  });

  it('tracks My Challenges across Active, Joined, and Finished, supports join-code lookup and host Close with 30-day TTL', async () => {
    const {
      closeCustomChallenge,
      createCustomChallenge,
      FINISHED_CHALLENGE_TTL_SEC,
      getCustomChallengeByJoinCode,
      getMyChallenges,
      joinOrRequestCustomChallenge,
      recordCustomChallengerFinish,
    } = await import('../src/server/core/customChallengeStore');
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    const host = {
      userId: 't2_host_mc',
      username: 'HostAce',
      snoovatarUrl: null,
      countryCode: 'US',
    };
    const challenger = {
      userId: 't2_joiner_mc',
      username: 'FastFriend',
      snoovatarUrl: null,
      countryCode: 'GB',
    };
    const dayKey = '2026-12-01';
    const baseNow = Date.UTC(2026, 11, 1, 15, 0, 0);

    const created = await createCustomChallenge({
      host,
      dayKey,
      mode: 'live',
      ruleId: 'reverse',
      playerLimit: 10,
      durationMs: 24 * 3600_000,
      approveJoiners: false,
      skipGhost: true,
      nowMs: baseNow,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Join code lookup finds the challenge
    const byCode = await getCustomChallengeByJoinCode(created.challenge.joinCode);
    expect(byCode?.id).toBe(created.challenge.id);

    // Challenger joins & posts a time
    const joined = await joinOrRequestCustomChallenge({
      challengeId: created.challenge.id,
      user: challenger,
      nowMs: baseNow + 5000,
    });
    expect(joined.ok).toBe(true);

    await recordCustomChallengerFinish({
      challengeId: created.challenge.id,
      user: challenger,
      timeMs: 11_400,
      completed: true,
      accuracyPct: 98,
      keyLog: [],
      nowMs: baseNow + 20_000,
    });

    // Host sees it in Active with leader FastFriend
    const hostList = await getMyChallenges(host.userId, baseNow + 25_000);
    expect(hostList.active).toHaveLength(1);
    expect(hostList.active[0]?.leaderUsername).toBe('FastFriend');
    expect(hostList.active[0]?.leaderTimeMs).toBe(11_400);
    expect(hostList.joined).toHaveLength(0);
    expect(hostList.finished).toHaveLength(0);

    // Challenger sees it in Joined with myTimeMs + myRank #1
    const challengerList = await getMyChallenges(challenger.userId, baseNow + 25_000);
    expect(challengerList.joined).toHaveLength(1);
    expect(challengerList.joined[0]?.myTimeMs).toBe(11_400);
    expect(challengerList.joined[0]?.myRank).toBe(1);

    // Host closes challenge -> moves to Finished for both host & challenger with 30-day TTL
    const closeNow = baseNow + 30_000;
    const closedRes = await closeCustomChallenge({
      challengeId: created.challenge.id,
      hostUserId: host.userId,
      nowMs: closeNow,
    });
    expect(closedRes.ok).toBe(true);

    const storedExp = kvExpiryMs.get(REDIS_KEYS.customChallenge(created.challenge.id));
    expect(storedExp).toBeDefined();
    const ttlDiffSec = Math.round(((storedExp ?? 0) - closeNow) / 1000);
    expect(ttlDiffSec).toBe(FINISHED_CHALLENGE_TTL_SEC);

    const hostAfterClose = await getMyChallenges(host.userId, closeNow + 1000);
    expect(hostAfterClose.active).toHaveLength(0);
    expect(hostAfterClose.finished).toHaveLength(1);
    expect(hostAfterClose.finished[0]?.leaderUsername).toBe('FastFriend');

    const challengerAfterClose = await getMyChallenges(challenger.userId, closeNow + 1000);
    expect(challengerAfterClose.joined).toHaveLength(0);
    expect(challengerAfterClose.finished).toHaveLength(1);
  });
});
