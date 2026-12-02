import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCustomChallengeRule, getCustomChallengeSequence } from '../src/shared/customChallenge';
import type { CustomChallenge } from '../src/shared/types';

const kvStore = new Map<string, string>();
const zsetStore = new Map<string, Map<string, number>>();
const setPostDataMock = vi.fn(async () => undefined);
const editPostMock = vi.fn(async () => undefined);
const getPostByIdMock = vi.fn(async () => ({
  id: 't3_chalpost1',
  setPostData: setPostDataMock,
  edit: editPostMock,
}));

vi.mock('@devvit/web/server', () => ({
  context: {
    appName: 'atoz-1v1',
    subredditName: 'atoz_1v1_dev',
  },
  reddit: {
    getPostById: (...args: unknown[]) => getPostByIdMock(...args),
    submitCustomPost: vi.fn(),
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

function makeBaseChallenge(overrides?: Partial<CustomChallenge>): CustomChallenge {
  const now = Date.UTC(2026, 11, 2, 8, 0, 0);
  const rule = getCustomChallengeRule('classic');
  return {
    id: 'cc_edit_001',
    joinCode: 'K7QX2M',
    postId: 't3_chalpost1',
    postUrl: 'https://www.reddit.com/r/atoz_1v1_dev/comments/chalpost1/',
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
    sequence: getCustomChallengeSequence('classic'),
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
      t2_p1: {
        userId: 't2_p1',
        username: 'rival_one',
        snoovatarUrl: null,
        countryCode: 'US',
        status: 'approved',
        requestedAt: now + 1000,
      },
      t2_p2: {
        userId: 't2_p2',
        username: 'rival_two',
        snoovatarUrl: null,
        countryCode: 'GB',
        status: 'approved',
        requestedAt: now + 2000,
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
      {
        userId: 't2_p1',
        username: 'rival_one',
        snoovatarUrl: null,
        countryCode: 'US',
        bestTimeMs: 8100,
        completed: true,
        beatHost: false,
        accuracyPct: 98,
        updatedAt: now + 5000,
      },
    ],
    liveInviteRoomByUser: {},
    ...overrides,
  };
}

describe('AtoZ v0.0.23 — Edit Button for Custom Challenges', () => {
  beforeEach(() => {
    kvStore.clear();
    zsetStore.clear();
    setPostDataMock.mockClear();
    editPostMock.mockClear();
    getPostByIdMock.mockClear();
  });

  it('rejects edits from non-hosts (403) and preserves joinCode, postId, postUrl, and daily limit', async () => {
    const {
      saveCustomChallenge,
      editCustomChallenge,
      getRemainingCustomChallengeQuota,
    } = await import('../src/server/core/customChallengeStore');
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    const ch = makeBaseChallenge();
    await saveCustomChallenge(ch, ch.createdAt);
    kvStore.set(REDIS_KEYS.challengeLimit('t2_host', '2026-12-02'), '1');

    // Non-host rejected
    const denied = await editCustomChallenge({
      challengeId: ch.id,
      editorUserId: 't2_p1',
      customTitle: 'Hijacked Title',
      customDescription: null,
      mode: 'ghost',
      ruleId: 'classic',
      limitMs: ch.limitMs,
      sequence: ch.sequence,
      playerLimit: 10,
      durationMs: ch.durationMs,
      approveJoiners: false,
      nowMs: ch.createdAt + 60_000,
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.status).toBe(403);
    }

    // Host text-only edit + more slots keeps standings, code, link, and daily quota unchanged
    const textEdit = await editCustomChallenge({
      challengeId: ch.id,
      editorUserId: 't2_host',
      customTitle: 'Friday Night Speedrun',
      customDescription: 'No warmups allowed',
      mode: 'ghost',
      ruleId: 'classic',
      limitMs: ch.limitMs,
      sequence: ch.sequence,
      playerLimit: 25,
      durationMs: 48 * 3_600_000,
      updateDuration: true,
      approveJoiners: false,
      nowMs: ch.createdAt + 120_000,
    });

    expect(textEdit.ok).toBe(true);
    if (textEdit.ok) {
      expect(textEdit.boardReset).toBe(false);
      expect(textEdit.needsHostSetupRun).toBe(false);
      expect(textEdit.challenge.customTitle).toBe('Friday Night Speedrun');
      expect(textEdit.challenge.customDescription).toBe('No warmups allowed');
      expect(textEdit.challenge.joinCode).toBe('K7QX2M');
      expect(textEdit.challenge.postId).toBe('t3_chalpost1');
      expect(textEdit.challenge.postUrl).toBe(
        'https://www.reddit.com/r/atoz_1v1_dev/comments/chalpost1/'
      );
      expect(textEdit.challenge.entries).toHaveLength(2);
      expect(textEdit.challenge.editedAt).toBe(ch.createdAt + 120_000);
    }

    // Daily quota NOT consumed (still 2 of 3 left)
    expect(await getRemainingCustomChallengeQuota('t2_host', '2026-12-02')).toBe(2);
    // Redis post->challenge mapping still points to the same challenge
    expect(kvStore.get(REDIS_KEYS.postCustomChallenge('t3_chalpost1'))).toBe('cc_edit_001');
  });

  it('blocks lowering max players below already-joined count and saves gameplay edit at once when 0 players played', async () => {
    const { saveCustomChallenge, editCustomChallenge } = await import(
      '../src/server/core/customChallengeStore'
    );

    const ch = makeBaseChallenge(); // 2 challengers joined (rival_one + rival_two; host does not occupy a challenger slot)
    await saveCustomChallenge(ch, ch.createdAt);

    const lowered = await editCustomChallenge({
      challengeId: ch.id,
      editorUserId: 't2_host',
      customTitle: null,
      customDescription: null,
      mode: 'ghost',
      ruleId: 'classic',
      limitMs: ch.limitMs,
      sequence: ch.sequence,
      playerLimit: 1,
      durationMs: ch.durationMs,
      approveJoiners: false,
      nowMs: ch.createdAt + 10_000,
    });
    expect(lowered.ok).toBe(false);
    if (!lowered.ok) {
      expect(lowered.status).toBe(400);
      expect(lowered.error).toContain('2 players');
    }

    // Matching the current joined count (2) is allowed
    const equalLimit = await editCustomChallenge({
      challengeId: ch.id,
      editorUserId: 't2_host',
      customTitle: null,
      customDescription: null,
      mode: 'ghost',
      ruleId: 'classic',
      limitMs: ch.limitMs,
      sequence: ch.sequence,
      playerLimit: 2,
      durationMs: ch.durationMs,
      approveJoiners: false,
      nowMs: ch.createdAt + 12_000,
    });
    expect(equalLimit.ok).toBe(true);

    // Gameplay edit when 0 players have played -> saves immediately without confirm
    const unplayedLive = makeBaseChallenge({
      id: 'cc_edit_live_0',
      mode: 'live',
      hostTimeMs: null,
      hostGhost: null,
      entries: [],
    });
    await saveCustomChallenge(unplayedLive, unplayedLive.createdAt);

    const liveRuleChange = await editCustomChallenge({
      challengeId: unplayedLive.id,
      editorUserId: 't2_host',
      customTitle: 'Reverse Live',
      customDescription: null,
      mode: 'live',
      ruleId: 'reverse',
      limitMs: 30_000,
      sequence: getCustomChallengeSequence('reverse'),
      playerLimit: 10,
      durationMs: unplayedLive.durationMs,
      approveJoiners: false,
      confirmBoardReset: false,
      nowMs: unplayedLive.createdAt + 20_000,
    });
    expect(liveRuleChange.ok).toBe(true);
    if (liveRuleChange.ok) {
      expect(liveRuleChange.boardReset).toBe(false);
      expect(liveRuleChange.challenge.ruleId).toBe('reverse');
    }
  });

  it('requires confirmation before resetting board on gameplay edit after runs, requests new Ghost setup run, reopens Finished challenges, and syncs postData', async () => {
    const { saveCustomChallenge, editCustomChallenge } = await import(
      '../src/server/core/customChallengeStore'
    );
    const { syncCustomChallengeRedditPost } = await import('../src/server/core/post');

    const ch = makeBaseChallenge({ status: 'closed', closedAt: Date.UTC(2026, 11, 2, 9, 0, 0) });
    await saveCustomChallenge(ch, ch.createdAt);

    // 1. Gameplay edit without confirmBoardReset -> 409 warning with exact player count
    const unconfirmed = await editCustomChallenge({
      challengeId: ch.id,
      editorUserId: 't2_host',
      customTitle: 'Reverse Rematch',
      customDescription: null,
      mode: 'ghost',
      ruleId: 'reverse',
      limitMs: 30_000,
      sequence: getCustomChallengeSequence('reverse'),
      playerLimit: 10,
      durationMs: 24 * 3_600_000,
      updateDuration: true,
      approveJoiners: false,
      confirmBoardReset: false,
      nowMs: ch.createdAt + 4_000_000,
    });
    expect(unconfirmed.ok).toBe(false);
    if (!unconfirmed.ok) {
      expect(unconfirmed.status).toBe(409);
      expect(unconfirmed.requiresConfirmReset).toBe(true);
      expect(unconfirmed.affectedPlayersCount).toBe(2);
      expect(unconfirmed.error).toContain("This resets the board. 2 players' times will be cleared.");
    }

    // 2. Confirmed -> clears entries, sets rulesChangedResetAt, reopens & sets awaiting-host for new Ghost setup run
    const confirmed = await editCustomChallenge({
      challengeId: ch.id,
      editorUserId: 't2_host',
      customTitle: 'Reverse Rematch',
      customDescription: 'New rules!',
      mode: 'ghost',
      ruleId: 'reverse',
      limitMs: 30_000,
      sequence: getCustomChallengeSequence('reverse'),
      playerLimit: 10,
      durationMs: 24 * 3_600_000,
      updateDuration: true,
      approveJoiners: false,
      confirmBoardReset: true,
      nowMs: ch.createdAt + 4_005_000,
    });
    expect(confirmed.ok).toBe(true);
    if (confirmed.ok) {
      expect(confirmed.boardReset).toBe(true);
      expect(confirmed.needsHostSetupRun).toBe(true);
      expect(confirmed.reopened).toBe(true);
      expect(confirmed.challenge.entries).toEqual([]);
      expect(confirmed.challenge.rulesChangedResetAt).toBe(ch.createdAt + 4_005_000);
      expect(confirmed.challenge.status).toBe('awaiting-host');
      expect(confirmed.challenge.hostTimeMs).toBeNull();
      expect(confirmed.challenge.hostGhost).toBeNull();
      expect(confirmed.challenge.closedAt).toBeNull();
      expect(confirmed.challenge.joinCode).toBe('K7QX2M');
      expect(confirmed.challenge.postUrl).toBe(
        'https://www.reddit.com/r/atoz_1v1_dev/comments/chalpost1/'
      );

      // Sync Reddit postData
      const sync = await syncCustomChallengeRedditPost(confirmed.challenge);
      expect(sync.postDataUpdated).toBe(true);
      expect(sync.titleEditableOnReddit).toBe(false);
      expect(setPostDataMock).toHaveBeenCalledWith(
        expect.objectContaining({
          customChallengeId: 'cc_edit_001',
          title: 'Reverse Rematch',
        })
      );
    }
  });
});
