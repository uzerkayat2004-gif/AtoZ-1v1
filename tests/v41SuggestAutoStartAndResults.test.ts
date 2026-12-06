import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatAppAttributedSuggestionComment,
  parseAndValidateChallengeComment,
} from '../src/shared/communityChallenge';
import {
  createInitialReadyState,
  markPlayerPresenceInState,
  markPlayerReadyInState,
} from '../src/shared/readyStateMachine';
import { ALPHABET } from '../src/shared/sequences';
import type { KeyLogEntry } from '../src/shared/types';
import { REDIS_KEYS } from '../src/server/core/redisStore';
import {
  detectShareImageCapabilities,
  getOrderedResultImageActions,
} from '../src/client/utils/shareImage';

const { kvStore, mockRedis, mockReddit, mockContext } = vi.hoisted(() => {
  const kvStore = new Map<string, string>();
  const mockRedis = {
    get: vi.fn(async (key: string) => kvStore.get(key)),
    set: vi.fn(async (key: string, value: string, opts?: { nx?: boolean }) => {
      if (opts?.nx && kvStore.has(key)) return null;
      kvStore.set(key, value);
      return 'OK';
    }),
    del: vi.fn(async (...keys: string[]) => {
      let n = 0;
      for (const k of keys) {
        if (kvStore.delete(k)) n += 1;
      }
      return n;
    }),
    expire: vi.fn(async () => 1),
    incrBy: vi.fn(async (key: string, val: number) => {
      const next = Number.parseInt(kvStore.get(key) ?? '0', 10) + val;
      kvStore.set(key, String(next));
      return next;
    }),
    hGetAll: vi.fn(async () => ({})),
    hSet: vi.fn(async () => 1),
    zRange: vi.fn(async () => []),
    zAdd: vi.fn(async () => 1),
    zCard: vi.fn(async () => 0),
    zScore: vi.fn(async () => undefined),
    zRank: vi.fn(async () => undefined),
  };

  const mockReddit = {
    getCurrentUsername: vi.fn(async () => 'uzkay2525'),
    getSnoovatarUrl: vi.fn(async () => null),
    getCurrentUser: vi.fn(async () => null),
    submitComment: vi.fn(async () => ({ id: 't1_mock', authorName: 'atoz-1v1' })),
    getComments: vi.fn(() => ({ all: async () => [] })),
    getCommentById: vi.fn(async () => ({
      replies: { all: async () => [] },
    })),
  };

  const mockContext = {
    userId: 't2_uz',
    username: 'uzkay2525',
    postId: 't3_day11post',
    subredditName: 'atoz_1v1_dev',
  };

  return { kvStore, mockRedis, mockReddit, mockContext };
});

vi.mock('@devvit/web/server', () => ({
  redis: mockRedis,
  reddit: mockReddit,
  context: mockContext,
  realtime: { send: vi.fn(async () => undefined) },
}));

vi.mock('@devvit/web/client', () => ({
  canRunAsUser: vi.fn(async () => false),
  connectRealtime: vi.fn(() => ({ disconnect: vi.fn() })),
  navigateTo: vi.fn(),
  showToast: vi.fn(),
}));

describe('v0.0.41 — Suggest a challenge (USER + APP fallback + parser + quota)', () => {
  beforeEach(() => {
    kvStore.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('posts directly as USER when allowed and never invokes APP fallback', async () => {
    const { submitChallengeSuggestionComment } = await import(
      '../src/server/core/redditHelpers'
    );
    const appExec = vi.fn();
    const res = await submitChallengeSuggestionComment({
      postId: 't3_day11post',
      pinnedCommentId: 't1_pinned_day11',
      username: 'uzkay2525',
      kind: 'solo',
      rule: 'triple',
      limitSec: 20,
      name: 'Op',
      allowRunAsUser: true,
      executor: async () => ({ id: 't1_user_ok', authorName: 'uzkay2525' }),
      appExecutor: appExec,
    });

    expect(res.postedAs).toBe('USER');
    expect(res.commentId).toBe('t1_user_ok');
    expect(res.parentId).toBe('t1_pinned_day11');
    expect(res.commentText).toBe('!challenge mode=solo | rule=triple | limit=20s | name=Op');
    expect(appExec).not.toHaveBeenCalled();
  });

  it('falls back to posting as APP under pinned comment with "Suggested by u/<username>" when Reddit blocks USER actions', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { submitChallengeSuggestionComment } = await import(
      '../src/server/core/redditHelpers'
    );
    const appCalls: Array<{ id: string; text: string; runAs: 'APP' }> = [];

    const res = await submitChallengeSuggestionComment({
      postId: 't3_day11post',
      pinnedCommentId: 't1_pinned_day11',
      username: 'uzkay2525',
      kind: 'solo',
      rule: 'triple',
      limitSec: 20,
      name: 'Op',
      allowRunAsUser: false,
      appExecutor: async (opts) => {
        appCalls.push(opts);
        return { id: 't1_app_posted', authorName: 'atoz-1v1' };
      },
    });

    expect(res.postedAs).toBe('APP');
    expect(res.parentId).toBe('t1_pinned_day11');
    expect(res.commentId).toBe('t1_app_posted');
    expect(appCalls).toHaveLength(1);
    expect(appCalls[0]!.id).toBe('t1_pinned_day11');
    expect(appCalls[0]!.runAs).toBe('APP');
    expect(appCalls[0]!.text).toBe(
      'Suggested by u/uzkay2525\n!challenge mode=solo | rule=triple | limit=20s | name=Op'
    );
  });

  it('credits the real user in parseAndValidateChallengeComment and pickTopChallengeSuggestionFromPost for APP-attributed replies', async () => {
    const body = formatAppAttributedSuggestionComment(
      'SuccessFlashy1',
      '!challenge mode=solo | rule=triple | limit=20s | name=Op'
    );
    const parsed = parseAndValidateChallengeComment({
      body,
      authorUsername: 'atoz-1v1',
      authorUserId: 't2_app',
      commentId: 't1_app_reply',
      score: 9,
    });
    expect(parsed.valid).toBe(true);
    if (parsed.valid) {
      expect(parsed.spec.authorUsername).toBe('SuccessFlashy1');
      expect(parsed.spec.kind).toBe('solo');
      expect(parsed.spec.rule).toBe('triple');
      expect(parsed.spec.limitSec).toBe(20);
      expect(parsed.spec.name).toBe('Op');
    }

    kvStore.set(REDIS_KEYS.pinnedComment('t3_day11post'), 't1_pinned_day11');
    mockReddit.getComments.mockReturnValue({ all: async () => [] });
    mockReddit.getCommentById.mockResolvedValue({
      replies: {
        all: async () => [
          {
            id: 't1_app_reply',
            body,
            authorName: 'atoz-1v1',
            authorId: 't2_app',
            score: 12,
            removed: false,
            spam: false,
          },
        ],
      },
    });

    const { pickTopChallengeSuggestionFromPost } = await import(
      '../src/server/core/redditHelpers'
    );
    const winner = await pickTopChallengeSuggestionFromPost('t3_day11post');
    expect(winner).not.toBeNull();
    expect(winner?.authorUsername).toBe('SuccessFlashy1');
    expect(winner?.rule).toBe('triple');
    expect(winner?.name).toBe('Op');
  });

  it('increments daily suggestion quota only when USER or APP post succeeds (never on CLIPBOARD failure)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { api } = await import('../src/server/routes/api');
    const { getUtcDayKey } = await import('../src/shared/calendar');
    const dayKey = getUtcDayKey();
    const dailyKey = REDIS_KEYS.suggestDailyCount(dayKey, 't2_uz');

    // Case 1: missing daily post -> CLIPBOARD failure -> quota NOT incremented
    const failRes = await api.request('/challenge/suggest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'solo',
        rule: 'triple',
        limitSec: 20,
        name: 'Op',
        allowRunAsUser: false,
      }),
    });
    const failJson = (await failRes.json()) as { ok: boolean; postedAs: string };
    expect(failJson.ok).toBe(false);
    expect(failJson.postedAs).toBe('CLIPBOARD');
    expect(kvStore.get(dailyKey)).toBeUndefined();

    // Clear 60s cooldown for second test call
    for (const k of [...kvStore.keys()]) {
      if (k.includes('suggest-cd')) kvStore.delete(k);
    }

    // Case 2: valid daily post + pinned comment, allowRunAsUser=false -> APP fallback succeeds -> quota increments to 1
    kvStore.set(REDIS_KEYS.dailyPost(dayKey), 't3_day11post');
    kvStore.set(REDIS_KEYS.pinnedComment('t3_day11post'), 't1_pinned_day11');
    mockReddit.submitComment.mockResolvedValueOnce({
      id: 't1_app_posted_via_route',
      authorName: 'atoz-1v1',
    });

    const okRes = await api.request('/challenge/suggest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'solo',
        rule: 'triple',
        limitSec: 20,
        name: 'Op',
        allowRunAsUser: false,
      }),
    });
    const okJson = (await okRes.json()) as {
      ok: boolean;
      postedAs: string;
      commentText: string;
    };
    expect(okJson.ok).toBe(true);
    expect(okJson.postedAs).toBe('APP');
    expect(okJson.commentText).toContain('Suggested by u/uzkay2525');
    expect(kvStore.get(dailyKey)).toBe('1');
  });
});

describe('v0.0.41 — Bug 9: First-time join & mobile width never auto-start', () => {
  it('never auto-readies or auto-starts a 1v1 match vs bot when setMatchPresence(false) runs on first join', () => {
    const t0 = 5_000_000;
    const initial = createInitialReadyState({
      playerIds: ['human-1', 'bot-echo'],
      botUserIds: ['bot-echo'],
      nowMs: t0,
    });
    expect(initial.status).toBe('ready-check');
    expect(initial.readyBy['human-1']).toBe(false);
    expect(initial.readyBy['bot-echo']).toBe(true);

    // Simulates handleLiveMatchFound -> apiClient.setMatchPresence(matchId, false) on first join
    const afterPresence = markPlayerPresenceInState({
      state: initial,
      userId: 'human-1',
      hidden: false,
      botUserIds: ['bot-echo'],
      nowMs: t0 + 250,
    });
    expect(afterPresence.status).toBe('ready-check');
    expect(afterPresence.readyBy['human-1']).toBe(false);
    expect(afterPresence.roundStartAt).toBe(0);

    // Only explicit Start (markPlayerReadyInState) begins the countdown
    const afterStart = markPlayerReadyInState({
      state: afterPresence,
      userId: 'human-1',
      nowMs: t0 + 4000,
    });
    expect(afterStart.status).toBe('countdown');
    expect(afterStart.roundStartAt).toBeGreaterThan(t0 + 4000);
  });

  it('shows replay notice on Arena start screen and contains no auto-ready shortcut in readyStateMachine', () => {
    const smSrc = fs.readFileSync(path.resolve('src/shared/readyStateMachine.ts'), 'utf8');
    expect(smSrc).not.toContain('shouldAutoReady');

    const arenaSrc = fs.readFileSync(path.resolve('src/client/views/ArenaView.tsx'), 'utf8');
    expect(arenaSrc).toContain('data-testid="solo-replay-notice"');
    expect(arenaSrc).toContain("Replay — doesn&apos;t count for today&apos;s board");
  });
});

describe('v0.0.41 — Results screen layout, Back button, no Copy text, mobile width', () => {
  it('renders Solo Daily ResultView in exact requested order with real peach Back button and zero Copy text', async () => {
    const { ResultView } = await import('../src/client/views/ResultView');
    const keyLog: KeyLogEntry[] = ALPHABET.map((_, idx) => [idx, (idx + 1) * 180, true]);

    const html = renderToStaticMarkup(
      React.createElement(ResultView, {
        result: {
          kind: 'solo',
          mode: 'solo-daily',
          challengeName: 'Beat the Clock',
          dayKey: '2026-12-06',
          postNumber: 11,
          subredditName: 'atoz_1v1_dev',
          sequence: [...ALPHABET],
          keyLog,
          viewer: {
            userId: 't2_uz',
            username: 'uzkay2525',
            snoovatarUrl: null,
            countryCode: 'PK',
            countryChosen: true,
            streak: 3,
            bestStreak: 5,
            lastDailyDayKey: '2026-12-06',
            rating: 1200,
            rankedWins: 2,
            rankedLosses: 1,
            winsToday: 1,
            winsMonth: 4,
            cupWins: 0,
            pbSprintMs: 4200,
          },
          data: {
            ok: true,
            passed: true,
            completed: true,
            timeMs: 4680,
            accuracyPct: 100,
            mistakes: 0,
            reachedIndex: 26,
            totalLetters: 26,
            isNewPb: false,
            rank: 1,
            totalPlayers: 12,
            percentileFaster: 100,
            streak: 3,
            bestStreak: 5,
            ghostsBeaten: 3,
            ghostsTotal: 3,
            unverified: false,
            canShare: true,
            sharedToday: false,
            isPractice: false,
            isOfficialFirstFinish: true,
          },
        },
        theme: 'dark',
        audioProfile: 'classic',
        todayPostUrl: 'https://www.reddit.com/r/atoz_1v1_dev/comments/1ydvxju/',
        onPlayAgain: () => undefined,
        onOpenBoards: () => undefined,
        onBackHome: () => undefined,
      })
    );

    expect(html).not.toContain('Copy text');
    expect(html).not.toContain('Play again (practice)');
    expect(html).not.toContain('Sprint again');
    expect(html).not.toContain('autoFocus');

    // Back is a real btn-primary full-width button
    const backBtnMatch = /<button[^>]*data-testid="result-back-btn"[^>]*>/.exec(html);
    expect(backBtnMatch).not.toBeNull();
    expect(backBtnMatch?.[0]).toContain('btn-primary');
    expect(backBtnMatch?.[0]).toContain('w-full');

    // Exact vertical DOM order
    const idxRankPace = html.indexOf('Rank &amp; Pace');
    const idxStreak = html.indexOf('Daily Streak');
    const idxSlowest = html.indexOf('Slowest Keys');
    const idxPlayAgain = html.indexOf('data-testid="result-play-again-btn"');
    const idxBoards = html.indexOf('data-testid="result-boards-btn"');
    const idxBack = html.indexOf('data-testid="result-back-btn"');
    const idxPost = html.indexOf('data-testid="result-post-btn"');
    const idxPreview = html.indexOf('data-testid="result-preview-card-btn"');
    const idxImageActions = html.indexOf('data-testid="result-image-actions"');
    const idxTomorrow = html.indexOf('data-testid="result-tomorrow-challenge-box"');

    expect(idxRankPace).toBeGreaterThan(-1);
    expect(idxStreak).toBeGreaterThan(idxRankPace);
    expect(idxSlowest).toBeGreaterThan(idxStreak);
    expect(idxPlayAgain).toBeGreaterThan(idxSlowest);
    expect(idxBoards).toBeGreaterThan(idxPlayAgain);
    expect(idxBack).toBeGreaterThan(idxBoards);
    expect(idxPost).toBeGreaterThan(idxBack);
    expect(idxPreview).toBeGreaterThan(idxPost);
    expect(idxImageActions).toBeGreaterThan(idxPreview);
    expect(idxTomorrow).toBeGreaterThan(idxImageActions);

    // Mobile width (390px) image actions stay in one row with no Copy text
    const mobileCaps = detectShareImageCapabilities({
      innerWidth: 390,
      userAgent: 'iPhone Mobile Reddit',
      hasCoarsePointer: true,
      hasFileCtor: true,
      navigatorShare: async () => undefined,
      navigatorCanShare: () => true,
      hasClipboardItem: true,
      clipboardWrite: async () => undefined,
      hasAnchorDownload: true,
    });
    expect(getOrderedResultImageActions(mobileCaps)).toEqual([
      'copy-image',
      'download',
      'share',
    ]);
  });
});
