import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  formatPinnedDailyResultsComment,
  formatWordleResultComment,
} from '../src/shared/communityChallenge';
import { ALPHABET } from '../src/shared/sequences';
import type { KeyLogEntry } from '../src/shared/types';

vi.mock('@devvit/web/server', () => ({
  context: {
    appName: 'atoz-1v1',
    subredditName: 'atoz_1v1_dev',
  },
  reddit: {
    submitComment: vi.fn(),
    getCommentById: vi.fn(),
    getComments: vi.fn(),
    getCurrentUsername: vi.fn(),
  },
  redis: {
    get: vi.fn(),
    set: vi.fn(),
  },
}));

function buildSampleKeyLog(): KeyLogEntry[] {
  return ALPHABET.map((_, idx) => [idx, (idx + 1) * 160, true] as KeyLogEntry);
}

describe('Devvit User Comment & Pinned Thread Rules (v0.0.12)', () => {
  it('submits Post my result strictly as USER replying to the pinned comment id', async () => {
    const { submitDailyShareComment } = await import('../src/server/core/redditHelpers');
    const calls: Array<{ id: string; text: string; runAs: string }> = [];

    const res = await submitDailyShareComment({
      postId: 't3_post123',
      pinnedCommentId: 't1_pinned999',
      username: 'uzkay2525',
      postNumber: 12,
      challengeName: 'Beat the Clock',
      timeMs: 4321,
      rank: 1,
      streak: 4,
      allowRunAsUser: true,
      sequence: ALPHABET,
      keyLog: buildSampleKeyLog(),
      executor: async (opts) => {
        calls.push(opts);
        return { id: 't1_userreply1', authorName: 'uzkay2525' };
      },
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.id).toBe('t1_pinned999');
    expect(calls[0]!.runAs).toBe('USER');
    expect(res.postedAs).toBe('USER');
    expect(res.parentId).toBe('t1_pinned999');
    expect(res.targetType).toBe('pinned-reply');
    expect(res.commentText).toContain('AtoZ Day 12 · Beat the Clock');
  });

  it('never falls back to APP when allowRunAsUser is false or submitComment fails', async () => {
    const { submitDailyShareComment, submitChallengeSuggestionComment } = await import(
      '../src/server/core/redditHelpers'
    );

    const mockExecNoUser = vi.fn();
    const deniedShare = await submitDailyShareComment({
      postId: 't3_post123',
      pinnedCommentId: 't1_pinned999',
      username: 'uzkay2525',
      postNumber: 12,
      challengeName: 'Beat the Clock',
      timeMs: 4321,
      rank: 2,
      streak: 1,
      allowRunAsUser: false,
      sequence: ALPHABET,
      keyLog: buildSampleKeyLog(),
      executor: mockExecNoUser,
    });

    expect(mockExecNoUser).not.toHaveBeenCalled();
    expect(deniedShare.postedAs).toBe('CLIPBOARD');
    expect(deniedShare.parentId).toBeNull();
    expect(deniedShare.commentText).toContain('⏱ 4.321s');

    const appFallbackExec = vi.fn(async () => ({ id: 't1_app_suggest', authorName: 'atoz-1v1' }));
    const deniedSuggest = await submitChallengeSuggestionComment({
      postId: 't3_post123',
      pinnedCommentId: 't1_pinned999',
      username: 'uzkay2525',
      kind: 'solo',
      rule: 'reverse',
      limitSec: 20,
      name: 'Flip Run',
      allowRunAsUser: false,
      executor: mockExecNoUser,
      appExecutor: appFallbackExec,
    });
    expect(mockExecNoUser).not.toHaveBeenCalled();
    expect(appFallbackExec).toHaveBeenCalledTimes(1);
    expect(deniedSuggest.postedAs).toBe('APP');
    expect(deniedSuggest.parentId).toBe('t1_pinned999');
    expect(deniedSuggest.reason).toBe('user_actions_not_allowed');
    expect(deniedSuggest.commentText).toContain('Suggested by u/uzkay2525');
    expect(deniedSuggest.commentText).toContain('!challenge mode=solo');

    // Throwing USER executor still returns CLIPBOARD cleanly (never retries as APP)
    const failingExec = vi.fn(async () => {
      throw new Error('User actions not approved');
    });
    const failedShare = await submitDailyShareComment({
      postId: 't3_post123',
      pinnedCommentId: 't1_pinned999',
      username: 'player2',
      postNumber: 12,
      challengeName: 'Beat the Clock',
      timeMs: 5100,
      rank: 4,
      streak: 0,
      allowRunAsUser: true,
      sequence: ALPHABET,
      keyLog: buildSampleKeyLog(),
      executor: failingExec,
    });
    expect(failingExec).toHaveBeenCalledTimes(1);
    expect(failedShare.postedAs).toBe('CLIPBOARD');
  });

  it('deletes accidental app-authored comment on unapproved/playtest runAs fallback and returns CLIPBOARD', async () => {
    const { submitDailyShareComment, submitChallengeSuggestionComment } = await import(
      '../src/server/core/redditHelpers'
    );
    const deletedSpy = vi.fn(async () => undefined);

    const shareRes = await submitDailyShareComment({
      postId: 't3_post123',
      pinnedCommentId: 't1_pinned999',
      username: 'non_owner_player',
      postNumber: 12,
      challengeName: 'Beat the Clock',
      timeMs: 4900,
      rank: 3,
      streak: 2,
      allowRunAsUser: true,
      sequence: ALPHABET,
      keyLog: buildSampleKeyLog(),
      executor: async () => ({
        id: 't1_accidental_app',
        authorName: 'atoz-1v1',
        delete: deletedSpy,
      }),
    });

    expect(deletedSpy).toHaveBeenCalledTimes(1);
    expect(shareRes.postedAs).toBe('CLIPBOARD');

    const deletedSuggestSpy = vi.fn(async () => undefined);
    const appCalls: Array<{ id: string; text: string; runAs: 'APP' }> = [];
    const suggestRes = await submitChallengeSuggestionComment({
      postId: 't3_post123',
      pinnedCommentId: 't1_pinned999',
      username: 'non_owner_player',
      kind: 'duel',
      rule: 'classic',
      limitSec: 25,
      allowRunAsUser: true,
      executor: async () => ({
        id: 't1_accidental_app_2',
        authorName: 'atoz-1v1',
        delete: deletedSuggestSpy,
      }),
      appExecutor: async (opts) => {
        appCalls.push(opts);
        return { id: 't1_attributed_app_reply', authorName: 'atoz-1v1' };
      },
    });

    expect(deletedSuggestSpy).toHaveBeenCalledTimes(1);
    expect(appCalls).toHaveLength(1);
    expect(appCalls[0]!.id).toBe('t1_pinned999');
    expect(appCalls[0]!.text).toContain('Suggested by u/non_owner_player');
    expect(appCalls[0]!.text).toContain('!challenge mode=duel | rule=classic | limit=25s');
    expect(suggestRes.postedAs).toBe('APP');
    expect(suggestRes.commentId).toBe('t1_attributed_app_reply');
    expect(suggestRes.reason).toBe('unexpected_author_deleted');
  });

  it('allows optional short user note to post top-level strictly as USER', async () => {
    const { submitDailyShareComment } = await import('../src/server/core/redditHelpers');
    const calls: Array<{ id: string; text: string; runAs: string }> = [];

    const res = await submitDailyShareComment({
      postId: 't3_post123',
      pinnedCommentId: 't1_pinned999',
      username: 'uzkay2525',
      postNumber: 12,
      challengeName: 'Beat the Clock',
      timeMs: 4321,
      rank: 1,
      streak: 4,
      allowRunAsUser: true,
      userNote: 'Warmup PB today!',
      sequence: ALPHABET,
      keyLog: buildSampleKeyLog(),
      executor: async (opts) => {
        calls.push(opts);
        return { id: 't1_topuser', authorName: 'uzkay2525' };
      },
    });

    expect(calls[0]!.id).toBe('t3_post123');
    expect(calls[0]!.runAs).toBe('USER');
    expect(calls[0]!.text).toContain('Warmup PB today!');
    expect(res.targetType).toBe('top-level');
    expect(res.postedAs).toBe('USER');
  });

  it('requires pinned comment id for default score replies (never falls back to top-level or APP)', async () => {
    const { submitDailyShareComment } = await import('../src/server/core/redditHelpers');
    const execSpy = vi.fn();

    const res = await submitDailyShareComment({
      postId: 't3_post123',
      pinnedCommentId: null,
      username: 'uzkay2525',
      postNumber: 12,
      challengeName: 'Beat the Clock',
      timeMs: 4321,
      rank: 1,
      streak: 4,
      allowRunAsUser: true,
      sequence: ALPHABET,
      keyLog: buildSampleKeyLog(),
      executor: execSpy,
    });

    expect(execSpy).not.toHaveBeenCalled();
    expect(res.postedAs).toBe('CLIPBOARD');
    expect(res.parentId).toBeNull();
  });

  it('contains zero APP comment submission paths for daily score shares and only attributed APP fallback for suggestions', () => {
    const helpersSrc = fs.readFileSync(
      path.resolve('src/server/core/redditHelpers.ts'),
      'utf8'
    );
    const shareStart = helpersSrc.indexOf('export async function submitUserOnlyComment');
    const suggestStart = helpersSrc.indexOf('export async function submitChallengeSuggestionComment');
    expect(shareStart).toBeGreaterThan(-1);
    expect(suggestStart).toBeGreaterThan(shareStart);
    const dailyShareSection = helpersSrc.slice(shareStart, suggestStart);
    expect(dailyShareSection).not.toContain("runAs: 'APP'");
    expect(dailyShareSection).not.toContain('runAs: "APP"');

    const devvitCfg = JSON.parse(
      fs.readFileSync(path.resolve('devvit.json'), 'utf8')
    ) as { permissions?: { reddit?: { asUser?: string[] } } };
    expect(devvitCfg.permissions?.reddit?.asUser).toContain('SUBMIT_COMMENT');
  });

  it('formats live Top 10 and Final results pinned comment text and Wordle user note preview cleanly', () => {
    const live = formatPinnedDailyResultsComment({
      postNumber: 12,
      formattedDate: 'Nov 30, 2026',
      soloName: 'Beat the Clock',
      soloRows: [
        { rank: 1, username: 'uzkay2525', displayValue: '3.980s' },
        { rank: 2, username: 'qwerty_queen', displayValue: '4.120s' },
      ],
      isFinal: false,
    });
    expect(live).toContain("Today's results");
    expect(live).toContain('1. u/uzkay2525 — 3.980s');
    expect(live).toContain('2. u/qwerty_queen — 4.120s');

    const finalized = formatPinnedDailyResultsComment({
      postNumber: 12,
      formattedDate: 'Nov 30, 2026',
      soloName: 'Beat the Clock',
      soloRows: [{ rank: 1, username: 'uzkay2525', displayValue: '3.980s' }],
      isFinal: true,
    });
    expect(finalized).toContain('Final results');
    expect(finalized).toContain('Day closed!');

    const noteFormatted = formatWordleResultComment({
      postNumber: 12,
      challengeName: 'Beat the Clock',
      timeMs: 3980,
      rank: 1,
      streak: 3,
      gridString: '🟩🟩',
      userNote: 'Clean sweep!',
    });
    expect(noteFormatted.startsWith('Clean sweep!\n\nAtoZ Day 12')).toBe(true);
  });
});
