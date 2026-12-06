import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LeaderboardResponse } from '../src/shared/types';
import { REDIS_KEYS } from '../src/server/core/redisStore';

const { kvStore, mockRedis, mockReddit } = vi.hoisted(() => {
  const kvStore = new Map<string, string>();
  const mockRedis = {
    get: vi.fn(async (key: string) => kvStore.get(key)),
    set: vi.fn(async (key: string, value: string) => {
      kvStore.set(key, value);
      return 'OK';
    }),
    del: vi.fn(async (...keys: string[]) => {
      let removed = 0;
      for (const k of keys) {
        if (kvStore.delete(k)) removed += 1;
      }
      return removed;
    }),
    incrBy: vi.fn(async (key: string, value: number) => {
      const next = Number.parseInt(kvStore.get(key) ?? '0', 10) + value;
      kvStore.set(key, String(next));
      return next;
    }),
    expire: vi.fn(async () => 1),
    hGetAll: vi.fn(async () => ({})),
    zRange: vi.fn(async () => []),
  };
  const mockReddit = {
    submitComment: vi.fn(),
    getCommentById: vi.fn(),
    getComments: vi.fn(),
    getCurrentUsername: vi.fn(),
  };
  return { kvStore, mockRedis, mockReddit };
});

vi.mock('@devvit/web/server', () => ({
  context: {
    appName: 'atoz-1v1',
    subredditName: 'atoz_1v1_dev',
    postId: 't3_today_post',
  },
  reddit: mockReddit,
  redis: mockRedis,
}));

function makeBoard(
  tab: LeaderboardResponse['tab'],
  dayKey: string,
  rows: Array<{ rank: number; userId: string; username: string; displayValue: string; score: number }>
): LeaderboardResponse {
  return {
    tab,
    dayKey,
    totalPlayers: rows.length,
    rows: rows.map((r) => ({
      rank: r.rank,
      userId: r.userId,
      username: r.username,
      snoovatarUrl: null,
      countryCode: 'US',
      score: r.score,
      displayValue: r.displayValue,
    })),
    viewer: null,
  };
}

describe('Bug 6, Bug 7 & Bug 8: Audio error telemetry, Suggestion replies & Pinned results Top 3 updates', () => {
  beforeEach(() => {
    kvStore.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('Bug 7: posts challenge suggestion strictly as USER replying to today pinned comment ID (t1_...)', async () => {
    const { submitChallengeSuggestionComment } = await import(
      '../src/server/core/redditHelpers'
    );
    const calls: Array<{ id: string; text: string; runAs: string }> = [];

    const res = await submitChallengeSuggestionComment({
      postId: 't3_today_post',
      pinnedCommentId: 't1_today_pinned',
      username: 'uzkay2525',
      kind: 'solo',
      rule: 'reverse',
      limitSec: 20,
      name: 'Backwards Rush',
      allowRunAsUser: true,
      executor: async (opts) => {
        calls.push(opts);
        return { id: 't1_reply_42', authorName: 'uzkay2525' };
      },
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.id).toBe('t1_today_pinned');
    expect(calls[0]!.runAs).toBe('USER');
    expect(calls[0]!.text).toContain('!challenge mode=solo');
    expect(res.postedAs).toBe('USER');
    expect(res.parentId).toBe('t1_today_pinned');
    expect(res.commentId).toBe('t1_reply_42');
  });

  it('Bug 7: falls back to attributed APP reply when USER posting is blocked, returns CLIPBOARD only on real failure, and logs every reason', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { submitChallengeSuggestionComment } = await import(
      '../src/server/core/redditHelpers'
    );

    // 1. User posting not allowed (allowRunAsUser = false) -> falls back to APP reply with user credit
    const exec = vi.fn();
    const appCalls: Array<{ id: string; text: string; runAs: 'APP' }> = [];
    const fallbackFromDenied = await submitChallengeSuggestionComment({
      postId: 't3_today_post',
      pinnedCommentId: 't1_today_pinned',
      username: 'uzkay2525',
      kind: 'solo',
      rule: 'classic',
      limitSec: 15,
      allowRunAsUser: false,
      executor: exec,
      appExecutor: async (opts) => {
        appCalls.push(opts);
        return { id: 't1_app_fallback_1', authorName: 'atoz-1v1' };
      },
    });
    expect(exec).not.toHaveBeenCalled();
    expect(appCalls).toHaveLength(1);
    expect(appCalls[0]!.id).toBe('t1_today_pinned');
    expect(appCalls[0]!.text).toBe(
      'Suggested by u/uzkay2525\n!challenge mode=solo | rule=classic | limit=15s'
    );
    expect(fallbackFromDenied.postedAs).toBe('APP');
    expect(fallbackFromDenied.parentId).toBe('t1_today_pinned');
    expect(fallbackFromDenied.commentId).toBe('t1_app_fallback_1');
    expect(fallbackFromDenied.reason).toBe('user_actions_not_allowed');
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('[comment-error] flow=suggest')
    );
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('reason=user_actions_not_allowed')
    );

    // 2. Missing pinned comment ID -> never posts top-level on t3_post, returns CLIPBOARD
    const missingPinned = await submitChallengeSuggestionComment({
      postId: 't3_today_post',
      pinnedCommentId: null,
      username: 'uzkay2525',
      kind: 'duel',
      rule: 'shuffled',
      limitSec: 25,
      allowRunAsUser: true,
      executor: exec,
    });
    expect(exec).not.toHaveBeenCalled();
    expect(missingPinned.postedAs).toBe('CLIPBOARD');
    expect(missingPinned.reason).toBe('missing_pinned_comment_id');
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('reason=missing_pinned_comment_id')
    );

    // 3. Both USER and APP fallback throw -> returns CLIPBOARD and logs real reason
    const throwingExec = vi.fn(async () => {
      throw new Error('User actions not approved');
    });
    const throwingAppExec = vi.fn(async () => {
      throw new Error('Reddit comment endpoint down');
    });
    const failed = await submitChallengeSuggestionComment({
      postId: 't3_today_post',
      pinnedCommentId: 't1_today_pinned',
      username: 'uzkay2525',
      kind: 'solo',
      rule: 'double',
      limitSec: 30,
      allowRunAsUser: true,
      executor: throwingExec,
      appExecutor: throwingAppExec,
    });
    expect(throwingExec).toHaveBeenCalledTimes(1);
    expect(throwingAppExec).toHaveBeenCalledTimes(1);
    expect(failed.postedAs).toBe('CLIPBOARD');
    expect(failed.reason).toBe('app_fallback_failed');
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('detail=User actions not approved')
    );
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('reason=app_fallback_failed')
    );
  });

  it('Bug 7: scans replies under today pinned comment in pickTopChallengeSuggestionFromPost and shows exact clipboard fallback copy in UI', async () => {
    kvStore.set(REDIS_KEYS.pinnedComment('t3_daypost'), 't1_pinned_today');

    mockReddit.getComments.mockReturnValue({
      all: async () => [],
    });
    mockReddit.getCommentById.mockResolvedValue({
      replies: {
        all: async () => [
          {
            id: 't1_reply_pick',
            body: '!challenge mode=solo | rule=reverse | limit=18s | name=Pinned Pick',
            authorName: 'uzkay2525',
            authorId: 't2_uz',
            score: 14,
            removed: false,
            spam: false,
          },
        ],
      },
    });

    const { pickTopChallengeSuggestionFromPost } = await import(
      '../src/server/core/redditHelpers'
    );
    const picked = await pickTopChallengeSuggestionFromPost('t3_daypost');
    expect(picked).not.toBeNull();
    expect(picked?.authorUsername).toBe('uzkay2525');
    expect(picked?.rule).toBe('reverse');
    expect(picked?.name).toBe('Pinned Pick');

    const modalSrc = fs.readFileSync(
      path.resolve('src/client/components/SuggestChallengeModal.tsx'),
      'utf8'
    );
    expect(modalSrc).toContain(
      "Comment couldn't post, copied to clipboard, paste it in the comments"
    );
  });

  it('Bug 8: creates one pinned APP comment per day with lock and updates it immediately as APP when Top 3 changes', async () => {
    const dayKey = '2026-12-06';
    const postId = 't3_day6';
    kvStore.set(REDIS_KEYS.dailyPost(dayKey), postId);
    kvStore.set(REDIS_KEYS.dayPostNumber(dayKey), '11');

    const distinguishSpy = vi.fn(async () => undefined);
    mockReddit.submitComment.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return { id: 't1_pinned_day6', distinguish: distinguishSpy };
    });

    const { ensurePinnedDailyResultsComment, syncPinnedResultsAfterDailyFinish } = await import(
      '../src/server/core/redditHelpers'
    );

    // Two concurrent creation requests -> only ONE APP comment submitted
    const [idA, idB] = await Promise.all([
      ensurePinnedDailyResultsComment({
        postId,
        dayKey,
        postNumber: 11,
        soloName: 'Beat the Clock',
        formattedDate: 'Dec 6, 2026',
      }),
      ensurePinnedDailyResultsComment({
        postId,
        dayKey,
        postNumber: 11,
        soloName: 'Beat the Clock',
        formattedDate: 'Dec 6, 2026',
      }),
    ]);

    expect(mockReddit.submitComment).toHaveBeenCalledTimes(1);
    expect(mockReddit.submitComment).toHaveBeenCalledWith(
      expect.objectContaining({ id: postId, runAs: 'APP' })
    );
    expect(idA).toBe('t1_pinned_day6');
    expect(idB).toBe('t1_pinned_day6');
    expect(kvStore.get(REDIS_KEYS.pinnedComment(postId))).toBe('t1_pinned_day6');

    // Now finish a run that takes #1 -> edits pinned comment immediately
    const edits: string[] = [];
    const soloRows = [
      { rank: 1, userId: 't2_u1', username: 'uzkay2525', displayValue: '3.450s', score: 3450 },
    ];
    const fetchBoardFn = vi.fn(async (tab: LeaderboardResponse['tab']) =>
      tab === 'today-solo' ? makeBoard(tab, dayKey, soloRows) : makeBoard(tab, dayKey, [])
    );
    const getCommentByIdFn = vi.fn(async () => ({
      edit: async ({ text }: { text: string }) => {
        edits.push(text);
      },
    }));

    const updated1 = await syncPinnedResultsAfterDailyFinish({
      dayKey,
      deps: { fetchBoardFn, getCommentByIdFn },
    });
    expect(updated1).toBe(true);
    expect(edits).toHaveLength(1);
    expect(edits[0]).toContain('1. u/uzkay2525 — 3.450s');

    // A 4th-place run that does NOT change Top 3 skips redundant edit
    soloRows.push(
      { rank: 2, userId: 't2_u2', username: 'bob', displayValue: '3.900s', score: 3900 },
      { rank: 3, userId: 't2_u3', username: 'cara', displayValue: '4.200s', score: 4200 }
    );
    await syncPinnedResultsAfterDailyFinish({
      dayKey,
      deps: { fetchBoardFn, getCommentByIdFn },
    });
    expect(edits).toHaveLength(2);

    soloRows.push({
      rank: 4,
      userId: 't2_u4',
      username: 'dave',
      displayValue: '4.500s',
      score: 4500,
    });
    const updatedOnRank4 = await syncPinnedResultsAfterDailyFinish({
      dayKey,
      deps: { fetchBoardFn, getCommentByIdFn },
    });
    expect(updatedOnRank4).toBe(false);
    expect(edits).toHaveLength(2);
  });

  it('Bug 8: two runs finishing at the same time never overwrite each other and final pinned comment shows latest Top 3', async () => {
    const dayKey = '2026-12-06';
    const postId = 't3_day6_race';
    kvStore.set(REDIS_KEYS.dailyPost(dayKey), postId);
    kvStore.set(REDIS_KEYS.dayPostNumber(dayKey), '11');
    kvStore.set(REDIS_KEYS.pinnedComment(postId), 't1_pinned_race');

    let currentSoloRows = [
      { rank: 1, userId: 't2_alice', username: 'alice', displayValue: '4.100s', score: 4100 },
    ];

    let activeEdits = 0;
    let maxConcurrentEdits = 0;
    const editedBodies: string[] = [];
    let releaseFirstEdit!: () => void;
    const firstEditStarted = new Promise<void>((resolve) => {
      releaseFirstEdit = resolve;
    });
    let unblockFirstEdit!: () => void;
    const firstEditGate = new Promise<void>((resolve) => {
      unblockFirstEdit = resolve;
    });

    const fetchBoardFn = vi.fn(async (tab: LeaderboardResponse['tab']) =>
      tab === 'today-solo'
        ? makeBoard(tab, dayKey, currentSoloRows.map((r) => ({ ...r })))
        : makeBoard(tab, dayKey, [])
    );

    const getCommentByIdFn = vi.fn(async () => ({
      edit: async ({ text }: { text: string }) => {
        activeEdits += 1;
        maxConcurrentEdits = Math.max(maxConcurrentEdits, activeEdits);
        if (editedBodies.length === 0) {
          releaseFirstEdit();
          await firstEditGate;
        }
        editedBodies.push(text);
        activeEdits -= 1;
      },
    }));

    const { syncPinnedResultsAfterDailyFinish } = await import(
      '../src/server/core/redditHelpers'
    );

    // Run 1 (Alice) starts updating pinned comment and holds lock while edit is in flight
    const run1Promise = syncPinnedResultsAfterDailyFinish({
      dayKey,
      deps: { fetchBoardFn, getCommentByIdFn },
    });
    await firstEditStarted;

    // While Run 1's edit is in flight, Bob finishes faster and takes #1
    currentSoloRows = [
      { rank: 1, userId: 't2_bob', username: 'bob', displayValue: '3.650s', score: 3650 },
      { rank: 2, userId: 't2_alice', username: 'alice', displayValue: '4.100s', score: 4100 },
    ];
    const run2Result = await syncPinnedResultsAfterDailyFinish({
      dayKey,
      deps: { fetchBoardFn, getCommentByIdFn },
    });
    // Run 2 saw lock busy and queued a dirty follow-up pass instead of racing edit()
    expect(run2Result).toBe(false);
    expect(kvStore.get(REDIS_KEYS.pinnedUpdateDirty(postId))).toBe('1');

    // Let Run 1's edit finish -> lock holder must detect dirty flag and run a second pass
    unblockFirstEdit();
    const run1Result = await run1Promise;

    expect(run1Result).toBe(true);
    expect(maxConcurrentEdits).toBe(1);
    expect(editedBodies).toHaveLength(2);
    expect(editedBodies[0]).toContain('1. u/alice — 4.100s');
    expect(editedBodies[1]).toContain('1. u/bob — 3.650s');
    expect(editedBodies[1]).toContain('2. u/alice — 4.100s');
    // Lock released cleanly
    expect(kvStore.has(REDIS_KEYS.pinnedUpdateLock(postId))).toBe(false);
  });

  it('Bug 8: all daily finish paths wire syncPinnedResultsAfterDailyFinish', () => {
    const apiSrc = fs.readFileSync(path.resolve('src/server/routes/api.ts'), 'utf8');
    const matchSrc = fs.readFileSync(path.resolve('src/server/core/matchEngine.ts'), 'utf8');
    expect(apiSrc).toContain('syncPinnedResultsAfterDailyFinish');
    expect(matchSrc).toContain('syncPinnedResultsAfterDailyFinish');
  });

  it('Bug 6: ArenaView shows "Captions only" (never silent "Listening…") on fallback and SoundEngine logs audio errors to Devvit telemetry', async () => {
    const arenaSrc = fs.readFileSync(path.resolve('src/client/views/ArenaView.tsx'), 'utf8');
    expect(arenaSrc).toContain("ruleAutoPlay.phase === 'fallback'");
    expect(arenaSrc).toContain('Captions only');

    const telemetryBodies: Array<Record<string, unknown>> = [];
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    class LockedAudioContext {
      state: AudioContextState = 'suspended';
      sampleRate = 44100;
      currentTime = 0;
      destination = {} as AudioDestinationNode;
      createGain() {
        return { connect: vi.fn(), gain: { value: 1, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn() } };
      }
      createBuffer(channels: number, length: number, sampleRate: number) {
        const data = new Float32Array(length);
        return {
          length,
          numberOfChannels: channels,
          sampleRate,
          duration: length / sampleRate,
          getChannelData: () => data,
        };
      }
      async resume() {
        throw new Error('NotAllowedError');
      }
      async decodeAudioData() {
        return { length: 100, numberOfChannels: 1, sampleRate: 44100, duration: 0.1 };
      }
    }

    vi.stubGlobal('document', { baseURI: 'https://atoz.local/game.html' });
    vi.stubGlobal('window', {
      AudioContext: LockedAudioContext,
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      location: { href: 'https://atoz.local/game.html' },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/telemetry/audio-error' && typeof init?.body === 'string') {
          telemetryBodies.push(JSON.parse(init.body) as Record<string, unknown>);
          return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            entries: [
              {
                id: 'kai_explain_ranked',
                category: 'explain_feature_ranked',
                characterId: 'kai',
                characterName: 'Kai',
                file: 'audio/voice/kai.sprite.mp3',
                startMs: 0,
                durationMs: 40,
                caption: 'Ranked 1v1',
                available: true,
              },
            ],
          }),
        } as Response;
      })
    );

    const { SoundEngine } = await import('../src/client/engine/soundEngine');
    const engine = new SoundEngine();
    engine.setActiveAnnouncer('kai');

    const states: string[] = [];
    const out = await engine.playFeatureExplainer('ranked', {
      suppressCaption: true,
      loadTimeoutMs: 80,
      onPlaybackState: (s) => states.push(s),
    });

    expect(out.ok).toBe(false);
    expect(out.error).toBe('audiocontext_locked');
    expect(states).not.toContain('playing');
    expect(states[states.length - 1]).toBe('fallback');
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('reason=audiocontext_locked'));
    expect(telemetryBodies).toContainEqual(
      expect.objectContaining({
        category: 'explain_feature_ranked',
        reason: 'audiocontext_locked',
      })
    );
  });
});
