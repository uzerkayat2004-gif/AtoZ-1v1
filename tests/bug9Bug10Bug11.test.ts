import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIVE_MATCH_CONFIG, MATCHMAKING_CONFIG } from '../src/shared/config';
import {
  applyMatchForfeit,
  buildInitialCupGroups,
  countRealHumanMatchesPlayed,
  createPlayoffScaffold,
  getCupGroupStandings,
  getCupWinsNeeded,
  isFakeHumanCupMatch,
  repairFakeHumanCupState,
  resolveGslGroupStep,
  resolvePlayoffBracketStep,
} from '../src/shared/cup';
import {
  advanceReadyAndCountdownState,
  createInitialReadyState,
  markPlayerReadyInState,
} from '../src/shared/readyStateMachine';
import {
  applyRuleGatePlaybackState,
  applyRuleGateSequenceFinished,
  applyRuleGateSkip,
  createRuleGateState,
  resolveReadyScreenKeyAction,
} from '../src/shared/ruleGate';
import { ALPHABET } from '../src/shared/sequences';
import { createTypingState, processTypingKey } from '../src/shared/typingEngine';
import type { CupMatch, CupParticipant, CupSittingRecord, PlayerProfile } from '../src/shared/types';

const { kvStore, zSets, hashStore, mockRedis } = vi.hoisted(() => {
  const kvStore = new Map<string, string>();
  const zSets = new Map<string, Map<string, number>>();
  const hashStore = new Map<string, Record<string, string>>();

  const getZ = (key: string) => {
    let m = zSets.get(key);
    if (!m) {
      m = new Map<string, number>();
      zSets.set(key, m);
    }
    return m;
  };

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
        zSets.delete(k);
        hashStore.delete(k);
      }
      return n;
    }),
    expire: vi.fn(async () => 1),
    incrBy: vi.fn(async (key: string, val: number) => {
      const next = Number.parseInt(kvStore.get(key) ?? '0', 10) + val;
      kvStore.set(key, String(next));
      return next;
    }),
    hSet: vi.fn(async (key: string, fields: Record<string, string>) => {
      const cur = hashStore.get(key) ?? {};
      hashStore.set(key, { ...cur, ...fields });
      return Object.keys(fields).length;
    }),
    hGet: vi.fn(async (key: string, field: string) => hashStore.get(key)?.[field]),
    hGetAll: vi.fn(async (key: string) => ({ ...(hashStore.get(key) ?? {}) })),
    hDel: vi.fn(async (key: string, fields: string[]) => {
      const cur = hashStore.get(key);
      if (!cur) return 0;
      let n = 0;
      for (const f of fields) {
        if (f in cur) {
          delete cur[f];
          n += 1;
        }
      }
      return n;
    }),
    zAdd: vi.fn(async (key: string, ...entries: Array<{ member: string; score: number }>) => {
      const z = getZ(key);
      for (const e of entries) z.set(e.member, e.score);
      return entries.length;
    }),
    zRem: vi.fn(async (key: string, members: string[]) => {
      const z = getZ(key);
      let n = 0;
      for (const m of members) {
        if (z.delete(m)) n += 1;
      }
      return n;
    }),
    zScore: vi.fn(async (key: string, member: string) => {
      const z = zSets.get(key);
      return z?.has(member) ? z.get(member)! : undefined;
    }),
    zRank: vi.fn(async (key: string, member: string) => {
      const z = zSets.get(key);
      if (!z || !z.has(member)) return undefined;
      const sorted = [...z.entries()].sort((a, b) => a[1] - b[1]);
      return sorted.findIndex(([m]) => m === member);
    }),
    zCard: vi.fn(async (key: string) => zSets.get(key)?.size ?? 0),
    zRange: vi.fn(async (key: string, start: number, stop: number) => {
      const z = zSets.get(key);
      if (!z) return [];
      const sorted = [...z.entries()]
        .sort((a, b) => a[1] - b[1])
        .map(([member, score]) => ({ member, score }));
      const end = stop < 0 ? sorted.length + stop + 1 : stop + 1;
      return sorted.slice(start, end);
    }),
    watch: vi.fn(async () => {
      const queued: Array<() => Promise<unknown>> = [];
      const txn = {
        multi: vi.fn(async () => undefined),
        set: vi.fn((key: string, value: string) => {
          queued.push(() => mockRedis.set(key, value));
          return txn;
        }),
        del: vi.fn((...keys: string[]) => {
          queued.push(() => mockRedis.del(...keys));
          return txn;
        }),
        zRem: vi.fn((key: string, members: string[]) => {
          queued.push(() => mockRedis.zRem(key, members));
          return txn;
        }),
        exec: vi.fn(async () => {
          const out: unknown[] = [];
          for (const op of queued) out.push(await op());
          return out;
        }),
        unwatch: vi.fn(async () => undefined),
      };
      return txn;
    }),
  };

  return { kvStore, zSets, hashStore, mockRedis };
});

vi.mock('@devvit/web/server', () => ({
  context: {
    appName: 'atoz-1v1',
    subredditName: 'atoz_1v1_dev',
    postId: 't3_today_post',
  },
  reddit: {
    submitComment: vi.fn(),
    getCommentById: vi.fn(),
    getComments: vi.fn(),
    getCurrentUsername: vi.fn(),
  },
  redis: mockRedis,
  realtime: {
    send: vi.fn(async () => undefined),
  },
}));

import { joinMatchmakingQueue, pollQueueStatus } from '../src/server/core/matchmaking';
import { REDIS_KEYS, recordDuelDailyBoardEntry } from '../src/server/core/redisStore';

function makeHuman(id: string, name: string, rating = 1200): Omit<CupParticipant, 'seed' | 'groupIndex'> {
  return {
    userId: id,
    username: name,
    snoovatarUrl: null,
    rating,
    isBot: false,
  };
}

function makeFakePlayedRounds(match: CupMatch, winnerId: string, count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    roundNumber: idx + 1,
    sequence: [...ALPHABET],
    winnerUserId: winnerId,
    p1: {
      userId: match.p1!.userId,
      timeMs: winnerId === match.p1!.userId ? 3800 + idx * 50 : 4500 + idx * 50,
      completed: true,
      cursor: 26,
      mistakes: 0,
      accuracyPct: 100,
      offsetsMs: ALPHABET.map((_, k) => (k + 1) * 140),
    },
    p2: {
      userId: match.p2!.userId,
      timeMs: winnerId === match.p2!.userId ? 3800 + idx * 50 : 4500 + idx * 50,
      completed: true,
      cursor: 26,
      mistakes: 0,
      accuracyPct: 100,
      offsetsMs: ALPHABET.map((_, k) => (k + 1) * 160),
    },
  }));
}

describe('Bug 9: Rule card stays with Start button (no auto-start, Enter starts, Space ignored)', () => {
  it('never auto-starts after rule voice ends, after Skip, or after Captions only fallback', () => {
    const initial = createRuleGateState(['solo:reverse'], { voiceOff: false, source: 'entry' });
    expect(initial.phase).toBe('loading');

    const playing = applyRuleGatePlaybackState(initial, 'playing');
    expect(playing?.phase).toBe('playing');

    // Voice ends naturally -> rule card stays on screen in 'ready' phase (never null / never auto-starts)
    const afterVoice = applyRuleGateSequenceFinished(playing, [{ ok: true }]);
    expect(afterVoice).not.toBeNull();
    expect(afterVoice?.phase).toBe('ready');

    // Pressing Skip while playing -> rule card stays on screen in 'ready' phase
    const afterSkip = applyRuleGateSkip(playing);
    expect(afterSkip).not.toBeNull();
    expect(afterSkip?.phase).toBe('ready');

    // Muted / Captions only -> stays in 'fallback' phase with no auto-start timer
    const muted = createRuleGateState(['solo:reverse'], { voiceOff: true, source: 'entry' });
    expect(muted.phase).toBe('fallback');
    const failedAudio = applyRuleGateSequenceFinished(initial, [{ ok: false }]);
    expect(failedAudio).not.toBeNull();
    expect(failedAudio?.phase).toBe('fallback');

    // Hear rules replay also never auto-starts when finished
    const hearRules = createRuleGateState(['duel:random-letters'], {
      voiceOff: false,
      source: 'hear-rules',
    });
    const hearRulesDone = applyRuleGateSequenceFinished(hearRules, [{ ok: true }]);
    expect(hearRulesDone?.phase).toBe('ready');
    expect(hearRulesDone?.source).toBe('hear-rules');
  });

  it('starts on Enter, ignores Space, and never counts keypresses before Start as errors or false starts', () => {
    const baseCtx = {
      hasRoundOverlay: false,
      hasRuleCard: true,
      isLiveReadyCheck: false,
      isRoundBreak: false,
      selfReady: false,
    };

    expect(resolveReadyScreenKeyAction('Enter', baseCtx)).toBe('start-from-rule-card');
    expect(resolveReadyScreenKeyAction('Enter', { ...baseCtx, hasRuleCard: false })).toBe('start');
    expect(resolveReadyScreenKeyAction(' ', baseCtx)).toBe('ignore');
    expect(resolveReadyScreenKeyAction(' ', { ...baseCtx, hasRuleCard: false })).toBe('ignore');
    expect(resolveReadyScreenKeyAction('a', baseCtx)).toBe('ignore');
    expect(resolveReadyScreenKeyAction('Z', { ...baseCtx, hasRuleCard: false })).toBe('ignore');

    // Typing engine in 'ready' phase ignores any letter press without mistakes or false starts
    const readyTyping = createTypingState([...ALPHABET]);
    const res = processTypingKey(readyTyping, 'A', 100);
    expect(res.type).toBe('ignored');
    expect(readyTyping.mistakes).toBe(0);
    expect(readyTyping.falseStarted).toBe(false);
    expect(readyTyping.cursor).toBe(0);
  });

  it('waits for BOTH live players in 1v1 and applies 30s timeout when opponent does not press Start', () => {
    expect(LIVE_MATCH_CONFIG.readyTimeoutMs).toBe(30_000);
    const t0 = 1_000_000;
    const s0 = createInitialReadyState({
      playerIds: ['human-a', 'human-b'],
      nowMs: t0,
    });
    expect(s0.status).toBe('ready-check');

    const s1 = markPlayerReadyInState({ state: s0, userId: 'human-a', nowMs: t0 + 2000 });
    expect(s1.status).toBe('ready-check');
    expect(s1.readyBy['human-a']).toBe(true);
    expect(s1.readyBy['human-b']).toBe(false);

    // Human A pressing Enter again while already waiting for opponent is ignored
    expect(
      resolveReadyScreenKeyAction('Enter', {
        hasRoundOverlay: false,
        hasRuleCard: true,
        isLiveReadyCheck: true,
        isRoundBreak: false,
        selfReady: true,
      })
    ).toBe('ignore');

    // Both press Start -> countdown starts
    const bothReady = markPlayerReadyInState({ state: s1, userId: 'human-b', nowMs: t0 + 5000 });
    expect(bothReady.status).toBe('countdown');

    // If Human B never presses Start -> 30s timeout triggers ready-timeout
    const timedOut = advanceReadyAndCountdownState({ state: s1, nowMs: t0 + 30_000 });
    expect(timedOut.status).toBe('cancelled');
    expect(timedOut.cancelReason).toBe('ready-timeout');

    // ArenaView has no Space-to-start branch and no finishRuleAutoPlayAndStartCountdown auto-start
    const arenaSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/client/views/ArenaView.tsx'),
      'utf8'
    );
    expect(arenaSource).not.toContain('finishRuleAutoPlayAndStartCountdown');
    expect(arenaSource).not.toContain("e.key === ' ' || e.key === 'Enter'");
  });
});

describe('Bug 10: Daily Cup never simulates human matches, enforces Bo3/Bo5, no-show is loss, repairs fake results', () => {
  it('never simulates a human match while resolving bot-vs-bot matches cleanly', () => {
    const dayKey = '2026-12-06';
    const { groups, bracketSize } = buildInitialCupGroups({
      dayKey,
      humans: [makeHuman('u1', 'PlayerOne', 1300)],
    });
    const sittings: Record<string, CupSittingRecord> = {};
    const steppedGroups = groups.map((g) =>
      resolveGslGroupStep({
        group: g,
        forceCloseForfeits: false,
        bestHumanMsToday: 4200,
        sittings,
      })
    );

    const groupA = steppedGroups[0]!;
    const humanMatch = groupA.matches[0];
    expect(humanMatch.p1?.userId).toBe('u1');
    expect(humanMatch.status).toBe('open');
    expect(humanMatch.winnerUserId).toBeNull();
    expect(humanMatch.rounds).toHaveLength(0);

    // Bot-vs-bot opening match in Group A resolves with watchable replay
    const botMatch = groupA.matches[1];
    expect(botMatch.p1?.isBot).toBe(true);
    expect(botMatch.p2?.isBot).toBe(true);
    expect(botMatch.status).toBe('finished');
    expect(botMatch.canWatch).toBe(true);
    expect(botMatch.rounds.length).toBeGreaterThanOrEqual(2);

    // Matches played count and standings reflect 0 real matches played for the human
    expect(countRealHumanMatchesPlayed({ groups: steppedGroups, playoffMatches: [] }, 'u1')).toBe(0);
    const standings = getCupGroupStandings(groupA);
    expect(standings['u1']).toEqual({ wins: 0, losses: 0, played: 0 });

    // Bo3 requires 2 wins, Bo5 Grand Final requires 3 wins
    expect(getCupWinsNeeded(3)).toBe(2);
    expect(getCupWinsNeeded(5)).toBe(3);
    const playoffs = createPlayoffScaffold(dayKey, bracketSize);
    const gf = playoffs.find((m) => m.roundKind === 'final')!;
    expect(gf.seriesFormat).toBe(5);
    expect(getCupWinsNeeded(gf.seriesFormat)).toBe(3);
  });

  it('marks missed human window as a forfeit loss (No-show), never a win', () => {
    const { groups } = buildInitialCupGroups({
      dayKey: '2026-12-06',
      humans: [makeHuman('u1', 'PlayerOne', 1300)],
    });
    const humanVsBot = groups[0]!.matches[0];
    const forfeited = applyMatchForfeit(humanVsBot);
    expect(forfeited.status).toBe('finished');
    expect(forfeited.forfeitReason).toBe('no-show-p1');
    expect(forfeited.winnerUserId).toBe(humanVsBot.p2!.userId);
    expect(forfeited.winnerUserId).not.toBe('u1');
    expect(forfeited.scores['u1']).toBe(0);
    // No-show match does NOT count as a real played match
    expect(
      countRealHumanMatchesPlayed(
        {
          groups: [{ ...groups[0]!, matches: [forfeited, ...groups[0]!.matches.slice(1)] as typeof groups[0]['matches'] }],
          playoffMatches: [],
        },
        'u1'
      )
    ).toBe(0);
  });

  it('repairs fake/simulated human Cup results on load while keeping the user real opening win', () => {
    const dayKey = '2026-12-06';
    const { groups, bracketSize } = buildInitialCupGroups({
      dayKey,
      humans: [makeHuman('u1', 'PlayerOne', 1300)],
    });
    const sittings: Record<string, CupSittingRecord> = {};
    const groupA = groups[0]!;
    const openA = groupA.matches[0];

    // User genuinely played and won Opening A 2-0 with real rounds replay
    const realOpeningWin: CupMatch = {
      ...openA,
      status: 'finished',
      winnerUserId: 'u1',
      scores: { u1: 2, [openA.p2!.userId]: 0 },
      playedBy: ['u1', openA.p2!.userId],
      rounds: makeFakePlayedRounds(openA, 'u1', 2),
      canWatch: true,
    };

    // Simulate the old bug where Winners', Semis, and Final were auto-won via double-no-show-seed
    const steppedWithReal = resolveGslGroupStep({
      group: {
        ...groupA,
        matches: [realOpeningWin, groupA.matches[1], groupA.matches[2], groupA.matches[3], groupA.matches[4]],
      },
      forceCloseForfeits: false,
      bestHumanMsToday: 4000,
      sittings,
    });
    const fakeWinners: CupMatch = {
      ...steppedWithReal.matches[2],
      status: 'finished',
      winnerUserId: 'u1',
      scores: { u1: 2, [steppedWithReal.matches[2].p2!.userId]: 0 },
      forfeitReason: 'double-no-show-seed',
      playedBy: [],
      rounds: [],
      canWatch: false,
    };
    expect(isFakeHumanCupMatch(fakeWinners)).toBe(true);

    const corruptGroupA = {
      ...steppedWithReal,
      matches: [
        realOpeningWin,
        steppedWithReal.matches[1],
        fakeWinners,
        steppedWithReal.matches[3],
        steppedWithReal.matches[4],
      ] as typeof groupA.matches,
      firstSeedUserId: 'u1',
    };
    const botGroupB = resolveGslGroupStep({
      group: groups[1]!,
      forceCloseForfeits: false,
      bestHumanMsToday: 4000,
      sittings,
    });
    const corruptPlayoffs = createPlayoffScaffold(dayKey, bracketSize);
    const fakeFinal: CupMatch = {
      ...corruptPlayoffs.find((m) => m.roundKind === 'final')!,
      p1: openA.p1,
      p2: botGroupB.participants[0]!,
      status: 'finished',
      winnerUserId: 'u1',
      scores: { u1: 3, [botGroupB.participants[0]!.userId]: 0 },
      forfeitReason: 'double-no-show-seed',
      playedBy: [],
      rounds: [],
      canWatch: false,
    };
    const repaired = repairFakeHumanCupState({
      dayKey,
      bracketSize,
      groups: [corruptGroupA, botGroupB],
      playoffMatches: corruptPlayoffs.map((m) => (m.roundKind === 'final' ? fakeFinal : m)),
      sittings,
      champion: openA.p1,
      bestHumanMsToday: 4000,
    });

    expect(repaired.repaired).toBe(true);
    expect(repaired.champion).toBeNull();
    // Real opening win is preserved with Watch replay
    const keptOpening = repaired.groups[0]!.matches[0];
    expect(keptOpening.status).toBe('finished');
    expect(keptOpening.winnerUserId).toBe('u1');
    expect(keptOpening.canWatch).toBe(true);
    expect(keptOpening.rounds).toHaveLength(2);
    // Next unplayed match (Winners') is reset to open with 0-0 / unplayed
    const resetWinners = repaired.groups[0]!.matches[2];
    expect(resetWinners.status).toBe('open');
    expect(resetWinners.winnerUserId).toBeNull();
    expect(resetWinners.forfeitReason).toBeUndefined();
    // Real matches played count equals exactly 1
    expect(
      countRealHumanMatchesPlayed(
        { groups: repaired.groups, playoffMatches: repaired.playoffMatches },
        'u1'
      )
    ).toBe(1);
    // Unplayed playoff matches are never forfeited by resolvePlayoffBracketStep with forceCloseForfeits: false
    const pfStep = resolvePlayoffBracketStep({
      groups: repaired.groups,
      playoffMatches: repaired.playoffMatches,
      bracketSize,
      nowMs: Date.UTC(2026, 11, 7, 0, 0),
      bestHumanMsToday: 4000,
      sittings,
      forceCloseForfeits: false,
    });
    expect(pfStep.champion).toBeNull();
  });
});

describe('Bug 11 (Reddit check): Daily 1v1 auto-matches bot at 10s and counts on Top 3', () => {
  beforeEach(() => {
    kvStore.clear();
    zSets.clear();
    hashStore.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps Today 1v1 queued until 10s (no bot-available offer), auto-matches a bot with unrankedBotFallback=false, and counts on Top 3', async () => {
    const profile: PlayerProfile = {
      userId: 't2_reddit_player',
      username: 'FastRedditor',
      snoovatarUrl: null,
      rating: 1650,
      rankedWins: 10,
      rankedLosses: 2,
      rankedWinStreak: 2,
      bestWinStreak: 4,
      lastRankedAt: 0,
      sprintPbMs: 3900,
      pbOffsetsMs: [],
      recentTimes: [4000, 3950, 3900],
      streak: 1,
      bestStreak: 3,
      lastStreakDay: '2026-12-05',
      totalRaces: 12,
      cupWins: 0,
      cupPodiums: 0,
      cupChampUntil: 0,
      gremlinsSlain: 0,
      gremlinBadgeUnlocked: false,
      bossesBeaten: 0,
      bossBadges: [],
      showRankFlair: true,
      challengeLeadAlerts: true,
      musicEnabled: true,
      battleMusicInMatches: false,
      letterStats: {},
      createdAt: Date.now() - 100_000,
    };

    const joinRes = await joinMatchmakingQueue(profile, 'duel-daily', { away: false });
    expect(joinRes.status).toBe('queued');

    // At 6s (past old 4.5s threshold), Today's 1v1 stays queued — never bot-available offer
    vi.advanceTimersByTime(6000);
    const at6s = await pollQueueStatus(profile.userId, { away: false });
    expect(at6s.status).toBe('queued');

    // At 10s, auto-matches a balanced Smart Bot in ready-check with unrankedBotFallback = false
    vi.advanceTimersByTime(MATCHMAKING_CONFIG.botFallbackWaitMs - 6000);
    const at10s = await pollQueueStatus(profile.userId, { away: false });
    expect(at10s.status).toBe('matched');
    expect(at10s.match).toBeDefined();
    expect(at10s.match!.mode).toBe('duel-daily');
    expect(at10s.match!.status).toBe('ready-check');
    expect(at10s.match!.unrankedBotFallback).toBe(false);
    expect(at10s.match!.players.some((p) => p.isBot)).toBe(true);

    // Winning the Daily 1v1 match records the human on Today's 1v1 Top 3 (lbDuel)
    const dayKey = at10s.match!.dayKey;
    const boardRes = await recordDuelDailyBoardEntry({
      userId: profile.userId,
      dayKey,
      boardScore: 7850,
      officialTimeMs: 7850,
      streakCount: 0,
      streakGamesPlayed: 1,
      streakTimesMs: [3900, 3950],
      streakClean: true,
      unverified: false,
      nowMs: Date.now(),
    });
    expect(boardRes.rank).toBe(1);
    const topRows = await mockRedis.zRange(REDIS_KEYS.lbDuel(dayKey), 0, 2);
    expect(topRows.map((r) => r.member)).toContain(profile.userId);
    expect(topRows.every((r) => !r.member.startsWith('bot:'))).toBe(true);
  });
});
