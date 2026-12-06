import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSoloChallengeByRuleId, getUtcDayKey } from '../src/shared/calendar';
import { LIVE_MATCH_CONFIG } from '../src/shared/config';
import {
  advanceReadyAndCountdownState,
  createInterRoundBreakState,
  getCountdownNumber,
  markPlayerReadyInState,
  resolveForfeitState,
} from '../src/shared/readyStateMachine';
import { generateSequence } from '../src/shared/sequences';
import type { KeyLogEntry, MatchState, PlayerProfile } from '../src/shared/types';
import { validateKeyLog } from '../src/shared/validation';

const kvStore = new Map<string, string>();
const kvExpiry = new Map<string, Date | undefined>();
const hashStore = new Map<string, Record<string, string>>();
const zsetStore = new Map<string, Map<string, number>>();

let currentMockUser: { id: string; username: string } | null = {
  id: 't2_p1',
  username: 'alice',
};

function makeCleanLog(length = 26, stepMs = 140, startMs = 100): KeyLogEntry[] {
  return Array.from({ length }, (_, idx) => [idx, startMs + idx * stepMs, true] as const);
}

function makeProfile(userId: string, username: string): PlayerProfile {
  return {
    userId,
    username,
    snoovatarUrl: null,
    countryCode: 'US',
    countrySelected: true,
    rating: 1200,
    tier: 'Gold',
    peakRating: 1200,
    rankedWins: 5,
    rankedLosses: 3,
    rankedMatchesPlayed: 8,
    placed: true,
    bestClassicMs: 4200,
    dailyStreak: 2,
    bestStreak: 4,
    totalRaces: 12,
    totalWins: 7,
    currentWinStreak: 1,
    bestWinStreak: 3,
    monthlyWins: 4,
    todayWins: 1,
    cupWins: 0,
    trollWins: 0,
    trollDaysPlayed: 0,
    trollGremlinSlayerUnlocked: false,
    title: null,
    unlockedTitles: [],
    lastPlayedDay: null,
    createdAt: 1_700_000_000_000,
  };
}

vi.mock('@devvit/web/server', () => {
  const getMap = (key: string) => {
    let m = zsetStore.get(key);
    if (!m) {
      m = new Map<string, number>();
      zsetStore.set(key, m);
    }
    return m;
  };
  const makeTx = () => {
    const ops: Array<() => void> = [];
    return {
      multi: vi.fn(async () => {}),
      unwatch: vi.fn(async () => {}),
      set: vi.fn(async (key: string, val: string, opts?: { expiration?: Date }) => {
        ops.push(() => {
          kvStore.set(key, val);
          kvExpiry.set(key, opts?.expiration);
        });
      }),
      del: vi.fn(async (...keys: string[]) => {
        ops.push(() => {
          for (const k of keys) kvStore.delete(k);
        });
      }),
      exec: vi.fn(async () => {
        for (const op of ops) op();
        return ['OK'];
      }),
    };
  };

  return {
    context: {
      subredditName: 'atoz_1v1_dev',
      postId: 't3_todaypost',
      postData: {},
      get userId() {
        return currentMockUser?.id;
      },
      get username() {
        return currentMockUser?.username;
      },
    },
    realtime: {
      send: vi.fn(async () => {}),
    },
    reddit: {
      getCurrentUsername: vi.fn(async () => currentMockUser?.username),
      getSnoovatarUrl: vi.fn(async () => undefined),
      getCurrentUser: vi.fn(async () => {
        if (!currentMockUser) return null;
        return {
          id: currentMockUser.id,
          username: currentMockUser.username,
          getSnoovatarUrl: async () => null,
          getModPermissionsForSubreddit: async () => [],
        };
      }),
    },
    redis: {
      watch: vi.fn(async () => makeTx()),
      get: vi.fn(async (key: string) => kvStore.get(key)),
      set: vi.fn(async (key: string, val: string, opts?: { expiration?: Date }) => {
        kvStore.set(key, val);
        kvExpiry.set(key, opts?.expiration);
        return 'OK';
      }),
      del: vi.fn(async (...keys: string[]) => {
        for (const k of keys) {
          kvStore.delete(k);
          kvExpiry.delete(k);
          hashStore.delete(k);
          zsetStore.delete(k);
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
      hGet: vi.fn(async (key: string, field: string) => hashStore.get(key)?.[field]),
      hSet: vi.fn(async (key: string, fields: Record<string, string>) => {
        hashStore.set(key, { ...(hashStore.get(key) ?? {}), ...fields });
        return Object.keys(fields).length;
      }),
      hIncrBy: vi.fn(async (key: string, field: string, delta: number) => {
        const h = hashStore.get(key) ?? {};
        const next = (Number.parseInt(h[field] ?? '0', 10) || 0) + delta;
        h[field] = String(next);
        hashStore.set(key, h);
        return next;
      }),
      zAdd: vi.fn(async (key: string, ...items: Array<{ member: string; score: number }>) => {
        const m = getMap(key);
        for (const it of items) m.set(it.member, it.score);
        return items.length;
      }),
      zIncrBy: vi.fn(async (key: string, member: string, delta: number) => {
        const m = getMap(key);
        const next = (m.get(member) ?? 0) + delta;
        m.set(member, next);
        return next;
      }),
      zRem: vi.fn(async (key: string, members: string[]) => {
        const m = getMap(key);
        let n = 0;
        for (const mem of members) if (m.delete(mem)) n++;
        return n;
      }),
      zCard: vi.fn(async (key: string) => getMap(key).size),
      zScore: vi.fn(async (key: string, member: string) => getMap(key).get(member)),
      zRank: vi.fn(async (key: string, member: string) => {
        const entries = [...getMap(key).entries()].sort((a, b) => a[1] - b[1]);
        const idx = entries.findIndex(([mem]) => mem === member);
        return idx >= 0 ? idx : undefined;
      }),
      zRange: vi.fn(async (key: string, start: number, stop: number) => {
        const entries = [...getMap(key).entries()].sort((a, b) => a[1] - b[1]);
        const end = stop < 0 ? entries.length : stop + 1;
        return entries.slice(start, end).map(([member, score]) => ({ member, score }));
      }),
    },
  };
});

function buildLiveMatch(params: {
  matchId: string;
  nowMs: number;
  seriesFormat?: 1 | 3 | 5 | 7;
  mode?: 'duel-daily' | 'ranked' | 'friend';
  duelKind?: MatchState['duelKind'];
  againstBot?: boolean;
}): MatchState {
  const dayKey = getUtcDayKey(params.nowMs);
  const seq = generateSequence('classic', { seed: 'seed-r1', runs: 1 });
  const p1Id = 't2_p1';
  const p2Id = params.againstBot ? 'bot_smart_1' : 't2_p2';
  return {
    matchId: params.matchId,
    ruleId: 'duel_classic_bo3',
    explainerClipId: 'duel_classic_bo3',
    dayKey,
    mode: params.mode ?? 'duel-daily',
    duelKind: params.duelKind ?? 'classic-bo3',
    seriesFormat: params.seriesFormat ?? 3,
    sequenceMode: 'classic',
    letterCount: seq.length,
    roundLimitMs: 30_000,
    status: 'racing',
    players: [
      {
        userId: p1Id,
        username: 'alice',
        snoovatarUrl: null,
        countryCode: 'US',
        rating: 1200,
        isBot: false,
      },
      {
        userId: p2Id,
        username: params.againstBot ? 'SmartBot' : 'bob',
        snoovatarUrl: null,
        countryCode: 'US',
        rating: 1200,
        isBot: Boolean(params.againstBot),
      },
    ],
    playerIds: [p1Id, p2Id],
    readyBy: { [p1Id]: true, [p2Id]: true },
    readyDeadlineAt: params.nowMs - 5000,
    currentRound: 1,
    roundSeed: 'seed-r1',
    sequence: seq,
    roundStartAt: params.nowMs - 4000,
    scores: { [p1Id]: 0, [p2Id]: 0 },
    submissions: {},
    roundHistory: [],
    winnerUserId: null,
    reason: null,
    rematchRequestedBy: [],
    rematchMatchId: null,
    createdAt: params.nowMs - 10_000,
    updatedAt: params.nowMs - 4000,
    lastHeartbeatAt: { [p1Id]: params.nowMs, [p2Id]: params.nowMs },
    lastProgressAt: { [p1Id]: params.nowMs, [p2Id]: params.nowMs },
    lastProgressIndex: { [p1Id]: 0, [p2Id]: 0 },
    botSchedules: params.againstBot
      ? {
          1: {
            roundNumber: 1,
            totalMs: 4200,
            events: Array.from({ length: 26 }, (_, i) => ({
              atMs: Math.round(((i + 1) / 26) * 4200),
              type: 'key' as const,
              index: i,
            })),
            accuracyPct: 100,
            mistakes: 0,
          },
        }
      : undefined,
  };
}

describe('AtoZ v0.0.28 Inter-round 30s break & Ready gate', () => {
  beforeEach(() => {
    kvStore.clear();
    kvExpiry.clear();
    hashStore.clear();
    zsetStore.clear();
    currentMockUser = { id: 't2_p1', username: 'alice' };
  });

  // ============================================================
  // 1. PURE STATE MACHINE TESTS
  // ============================================================

  it('readyStateMachine: Ready skips 30s break to 5s countdown (instant vs bot, waits for both humans)', () => {
    const t0 = 1_000_000;

    // Human vs Bot: both start unready; bot readies after short delay (~0.9-2.2s), human Ready at +4s starts 5s countdown
    const botBreak = createInterRoundBreakState({
      playerIds: ['human', 'bot'],
      botUserIds: ['bot'],
      nowMs: t0,
    });
    expect(botBreak.status).toBe('round-over');
    expect(botBreak.readyDeadlineAt).toBe(t0 + LIVE_MATCH_CONFIG.interRoundBreakMs);
    expect(botBreak.roundStartAt).toBe(0);
    expect(botBreak.readyBy['bot']).toBe(false);
    expect(botBreak.readyBy['human']).toBe(false);

    const botAfterReady = markPlayerReadyInState({
      state: botBreak,
      userId: 'human',
      nowMs: t0 + 4000,
    });
    expect(botAfterReady.status).toBe('countdown');
    expect(botAfterReady.roundStartAt).toBe(t0 + 4000 + 5000);
    expect(getCountdownNumber(botAfterReady.roundStartAt, t0 + 4000, 5)).toBe(5);
    expect(getCountdownNumber(botAfterReady.roundStartAt, t0 + 8100, 5)).toBe(1);
    expect(getCountdownNumber(botAfterReady.roundStartAt, t0 + 9000, 5)).toBe(0);

    // Human vs Human: first Ready waits; second Ready starts 5s countdown immediately
    const h2hBreak = createInterRoundBreakState({
      playerIds: ['u1', 'u2'],
      nowMs: t0,
    });
    expect(h2hBreak.readyBy['u1']).toBe(false);
    expect(h2hBreak.readyBy['u2']).toBe(false);

    const afterU1 = markPlayerReadyInState({ state: h2hBreak, userId: 'u1', nowMs: t0 + 3000 });
    expect(afterU1.status).toBe('round-over');
    expect(afterU1.readyBy['u1']).toBe(true);
    expect(afterU1.readyBy['u2']).toBe(false);
    expect(afterU1.roundStartAt).toBe(0);

    const afterU2 = markPlayerReadyInState({ state: afterU1, userId: 'u2', nowMs: t0 + 7500 });
    expect(afterU2.status).toBe('countdown');
    expect(afterU2.roundStartAt).toBe(t0 + 7500 + 5000);
  });

  it('readyStateMachine: 30s break timeout automatically starts 5s countdown instead of cancelling', () => {
    const t0 = 2_000_000;
    const brk = createInterRoundBreakState({
      playerIds: ['u1', 'u2'],
      nowMs: t0,
    });

    // At 29.9s still in break
    const almost = advanceReadyAndCountdownState({ state: brk, nowMs: t0 + 29_900 });
    expect(almost.status).toBe('round-over');

    // At 30.0s auto-starts 5s countdown (NOT cancelled!)
    const started = advanceReadyAndCountdownState({ state: brk, nowMs: t0 + 30_000 });
    expect(started.status).toBe('countdown');
    expect(started.cancelReason).toBeUndefined();
    expect(started.roundStartAt).toBe(t0 + 30_000 + 5000);

    // After 5s countdown -> racing
    const racing = advanceReadyAndCountdownState({ state: started, nowMs: t0 + 35_000 });
    expect(racing.status).toBe('racing');
  });

  it('readyStateMachine: leaving during inter-round break forfeits to the remaining player', () => {
    const res = resolveForfeitState({
      status: 'round-over',
      playerIds: ['u1', 'u2'],
      leavingUserId: 'u2',
    });
    expect(res.changed).toBe(true);
    expect(res.status).toBe('finished');
    expect(res.winnerUserId).toBe('u1');
    expect(res.reason).toBe('player-forfeit');
  });

  // ============================================================
  // 2. LIVE 1V1 SERVER ENGINE TESTS (H2H, SMART BOT, Bo5, RELOAD, ANTI-CHEAT)
  // ============================================================

  it('live-match H2H Bo3: R1 -> 30s break -> waits for both Ready -> 5s countdown -> R2 anti-cheat excludes break -> final round skips break', async () => {
    const {
      fetchSyncedMatchState,
      markMatchPlayerReady,
      submitMatchRoundFinish,
    } = await import('../src/server/core/matchEngine');
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    const baseNow = 1_770_000_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(baseNow);
    const matchId = 'match_h2h_bo3';
    const m0 = buildLiveMatch({ matchId, nowMs: baseNow, seriesFormat: 3, againstBot: false });
    kvStore.set(REDIS_KEYS.match(matchId), JSON.stringify(m0));
    kvStore.set(REDIS_KEYS.userMatch('t2_p1'), matchId);
    kvStore.set(REDIS_KEYS.userMatch('t2_p2'), matchId);

    // Round 1: p1 finishes in ~3.6s, p2 finishes in ~4.1s
    const p1LogR1 = makeCleanLog(26, 140, 100); // 3600ms
    const p2LogR1 = makeCleanLog(26, 160, 100); // 4100ms
    vi.spyOn(Date, 'now').mockReturnValue(m0.roundStartAt + 3700);
    const r1p1 = await submitMatchRoundFinish({
      matchId,
      userId: 't2_p1',
      round: 1,
      keyLog: p1LogR1,
      falseStarted: false,
      timedOut: false,
    });
    expect(r1p1.ok).toBe(true);
    vi.spyOn(Date, 'now').mockReturnValue(m0.roundStartAt + 4200);
    const r1End = await submitMatchRoundFinish({
      matchId,
      userId: 't2_p2',
      round: 1,
      keyLog: p2LogR1,
      falseStarted: false,
      timedOut: false,
    });
    expect(r1End.ok).toBe(true);
    if (!r1End.ok) return;

    // Must enter 30s break for Round 2!
    expect(r1End.match.status).toBe('round-over');
    expect(r1End.match.currentRound).toBe(2);
    expect(r1End.match.roundStartAt).toBe(0);
    expect(r1End.match.readyDeadlineAt).toBe(m0.roundStartAt + 4200 + 30_000);
    expect(r1End.match.readyBy).toEqual({ t2_p1: false, t2_p2: false });
    expect(r1End.match.scores).toEqual({ t2_p1: 1, t2_p2: 0 });
    expect(r1End.match.roundHistory).toHaveLength(1);

    // Reload during break -> /api/init lookup restores exact break state without forfeiting
    const activeMatchId = kvStore.get(REDIS_KEYS.userMatch('t2_p1'));
    expect(activeMatchId).toBe(matchId);
    const restored = await fetchSyncedMatchState(activeMatchId!);
    expect(restored).not.toBeNull();
    expect(restored!.status).toBe('round-over');
    expect(restored!.currentRound).toBe(2);
    expect(restored!.scores['t2_p1']).toBe(1);

    // Wait 12 seconds in break, then p1 taps Ready -> still waiting for p2!
    const tReady1 = m0.roundStartAt + 4200 + 12_000;
    vi.spyOn(Date, 'now').mockReturnValue(tReady1);
    const afterP1Ready = await markMatchPlayerReady(matchId, 't2_p1');
    expect(afterP1Ready.ok).toBe(true);
    if (!afterP1Ready.ok) return;
    expect(afterP1Ready.match.status).toBe('round-over');
    expect(afterP1Ready.match.readyBy['t2_p1']).toBe(true);
    expect(afterP1Ready.match.readyBy['t2_p2']).toBe(false);
    expect(afterP1Ready.match.roundStartAt).toBe(0);

    // 8 seconds later (20s total spent in break), p2 taps Ready -> immediately starts 5s countdown!
    const tReady2 = tReady1 + 8_000;
    vi.spyOn(Date, 'now').mockReturnValue(tReady2);
    const afterP2Ready = await markMatchPlayerReady(matchId, 't2_p2');
    expect(afterP2Ready.ok).toBe(true);
    if (!afterP2Ready.ok) return;
    expect(afterP2Ready.match.status).toBe('countdown');
    expect(afterP2Ready.match.roundStartAt).toBe(tReady2 + 5000);

    // Advance past 5s countdown into Round 2 racing
    const r2Start = afterP2Ready.match.roundStartAt;
    vi.spyOn(Date, 'now').mockReturnValue(r2Start + 100);
    const syncedR2 = await fetchSyncedMatchState(matchId);
    expect(syncedR2?.status).toBe('racing');

    // Anti-cheat check: sub-1.5s cheated keyLog in Round 2 is STILL rejected!
    const cheatLog = makeCleanLog(26, 40, 20); // 1020ms < 1500ms floor
    vi.spyOn(Date, 'now').mockReturnValue(r2Start + 1100);
    const cheatRes = await submitMatchRoundFinish({
      matchId,
      userId: 't2_p2',
      round: 2,
      keyLog: cheatLog,
      falseStarted: false,
      timedOut: false,
    });
    expect(cheatRes.ok).toBe(false);

    // Legit Round 2 runs after spending 20s in break: break time must NOT inflate R2 time or fail wall-clock check!
    const p1LogR2 = makeCleanLog(26, 130, 100); // 3350ms
    const p2LogR2 = makeCleanLog(26, 155, 100); // 3975ms
    vi.spyOn(Date, 'now').mockReturnValue(r2Start + 3500);
    await submitMatchRoundFinish({
      matchId,
      userId: 't2_p1',
      round: 2,
      keyLog: p1LogR2,
      falseStarted: false,
      timedOut: false,
    });
    vi.spyOn(Date, 'now').mockReturnValue(r2Start + 4100);
    const finalRes = await submitMatchRoundFinish({
      matchId,
      userId: 't2_p2',
      round: 2,
      keyLog: p2LogR2,
      falseStarted: false,
      timedOut: false,
    });
    expect(finalRes.ok).toBe(true);
    if (!finalRes.ok) return;

    // Final clinching round (2-0) must skip break and go straight to 'finished'!
    expect(finalRes.match.status).toBe('finished');
    expect(finalRes.match.winnerUserId).toBe('t2_p1');
    expect(finalRes.match.scores['t2_p1']).toBe(2);
    const r2Summary = finalRes.match.roundHistory[1]!;
    expect(r2Summary.players['t2_p1']?.validTimeMs).toBe(3350);
    expect(r2Summary.players['t2_p1']?.unverified).toBe(false);

    vi.restoreAllMocks();
  });

  it('live-match vs Smart Bot: bot is auto-ready in break, single Ready skips to 5s countdown, and 30s timeout auto-starts', async () => {
    const {
      fetchSyncedMatchState,
      markMatchPlayerReady,
      recordMatchHeartbeat,
      submitMatchRoundFinish,
    } = await import('../src/server/core/matchEngine');
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    const baseNow = 1_770_010_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(baseNow);

    // Match A: single Ready skips immediately
    const mA = buildLiveMatch({ matchId: 'match_bot_ready', nowMs: baseNow, againstBot: true });
    kvStore.set(REDIS_KEYS.match(mA.matchId), JSON.stringify(mA));
    vi.spyOn(Date, 'now').mockReturnValue(mA.roundStartAt + 4300);
    const afterR1A = await submitMatchRoundFinish({
      matchId: mA.matchId,
      userId: 't2_p1',
      round: 1,
      keyLog: makeCleanLog(26, 145, 100), // 3725ms beats bot 4200ms
      falseStarted: false,
      timedOut: false,
    });
    expect(afterR1A.ok).toBe(true);
    if (!afterR1A.ok) return;
    expect(afterR1A.match.status).toBe('round-over');
    expect(afterR1A.match.readyBy['bot_smart_1']).toBe(false);
    expect(afterR1A.match.readyBy['t2_p1']).toBe(false);

    const readyAt = mA.roundStartAt + 9000;
    vi.spyOn(Date, 'now').mockReturnValue(readyAt);
    const afterReadyA = await markMatchPlayerReady(mA.matchId, 't2_p1');
    expect(afterReadyA.ok).toBe(true);
    if (!afterReadyA.ok) return;
    expect(afterReadyA.match.status).toBe('countdown');
    expect(afterReadyA.match.roundStartAt).toBe(readyAt + 5000);

    // Match B: 30s timeout auto-starts 5s countdown without pressing Ready
    const mB = buildLiveMatch({ matchId: 'match_bot_timeout', nowMs: baseNow, againstBot: true });
    kvStore.set(REDIS_KEYS.match(mB.matchId), JSON.stringify(mB));
    const r1DoneAt = mB.roundStartAt + 4300;
    vi.spyOn(Date, 'now').mockReturnValue(r1DoneAt);
    const afterR1B = await submitMatchRoundFinish({
      matchId: mB.matchId,
      userId: 't2_p1',
      round: 1,
      keyLog: makeCleanLog(26, 145, 100),
      falseStarted: false,
      timedOut: false,
    });
    expect(afterR1B.ok).toBe(true);
    if (!afterR1B.ok) return;
    expect(afterR1B.match.status).toBe('round-over');

    // Heartbeat at +15s keeps player connected, then at +30s timeout auto-starts 5s countdown!
    vi.spyOn(Date, 'now').mockReturnValue(r1DoneAt + 15_000);
    await recordMatchHeartbeat(mB.matchId, 't2_p1');

    vi.spyOn(Date, 'now').mockReturnValue(r1DoneAt + 30_000);
    const afterTimeoutB = await fetchSyncedMatchState(mB.matchId);
    expect(afterTimeoutB?.status).toBe('countdown');
    expect(afterTimeoutB?.roundStartAt).toBe(r1DoneAt + 30_000 + 5000);

    vi.restoreAllMocks();
  });

  it('live-match: opponent leaving (explicit forfeit OR 20s silent disconnect) during break awards win', async () => {
    const {
      fetchSyncedMatchState,
      forfeitActiveMatch,
      recordMatchHeartbeat,
      submitMatchRoundFinish,
    } = await import('../src/server/core/matchEngine');
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    const baseNow = 1_770_020_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(baseNow);

    // Case 1: Explicit Leave during break
    const m1 = buildLiveMatch({ matchId: 'match_leave_brk', nowMs: baseNow, againstBot: false });
    kvStore.set(REDIS_KEYS.match(m1.matchId), JSON.stringify(m1));
    vi.spyOn(Date, 'now').mockReturnValue(m1.roundStartAt + 4000);
    await submitMatchRoundFinish({
      matchId: m1.matchId,
      userId: 't2_p1',
      round: 1,
      keyLog: makeCleanLog(26, 140, 100),
      falseStarted: false,
      timedOut: false,
    });
    await submitMatchRoundFinish({
      matchId: m1.matchId,
      userId: 't2_p2',
      round: 1,
      keyLog: makeCleanLog(26, 150, 100),
      falseStarted: false,
      timedOut: false,
    });

    vi.spyOn(Date, 'now').mockReturnValue(m1.roundStartAt + 9000);
    const afterForfeit = await forfeitActiveMatch(m1.matchId, 't2_p2');
    expect(afterForfeit?.status).toBe('finished');
    expect(afterForfeit?.winnerUserId).toBe('t2_p1');
    expect(afterForfeit?.reason).toBe('player-forfeit');

    // Case 2: Silent tab close during break (>20s heartbeat silence while opponent stays alive)
    const m2 = buildLiveMatch({ matchId: 'match_dc_brk', nowMs: baseNow, againstBot: false });
    kvStore.set(REDIS_KEYS.match(m2.matchId), JSON.stringify(m2));
    const r1EndAt = m2.roundStartAt + 4000;
    vi.spyOn(Date, 'now').mockReturnValue(r1EndAt);
    await submitMatchRoundFinish({
      matchId: m2.matchId,
      userId: 't2_p1',
      round: 1,
      keyLog: makeCleanLog(26, 140, 100),
      falseStarted: false,
      timedOut: false,
    });
    await submitMatchRoundFinish({
      matchId: m2.matchId,
      userId: 't2_p2',
      round: 1,
      keyLog: makeCleanLog(26, 150, 100),
      falseStarted: false,
      timedOut: false,
    });

    // p1 heartbeats at +12s, p2 is completely silent past 20s
    vi.spyOn(Date, 'now').mockReturnValue(r1EndAt + 12_000);
    await recordMatchHeartbeat(m2.matchId, 't2_p1');

    vi.spyOn(Date, 'now').mockReturnValue(r1EndAt + LIVE_MATCH_CONFIG.matchDisconnectForfeitMs + 1000);
    const afterDc = await fetchSyncedMatchState(m2.matchId);
    expect(afterDc?.status).toBe('finished');
    expect(afterDc?.winnerUserId).toBe('t2_p1');
    expect(afterDc?.reason).toBe('opponent-disconnected');

    vi.restoreAllMocks();
  });

  it('live-match Bo5 has breaks between rounds 1->2, 2->3, 3->4, 4->5 and win-streak (Bo1) has zero break', async () => {
    const {
      markMatchPlayerReady,
      submitMatchRoundFinish,
    } = await import('../src/server/core/matchEngine');
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    const baseNow = 1_770_030_000_000;

    // Win-streak (seriesFormat: 1) -> finishes immediately on R1 with NO break
    const mBo1 = buildLiveMatch({
      matchId: 'match_winstreak_bo1',
      nowMs: baseNow,
      seriesFormat: 1,
      duelKind: 'win-streak',
      againstBot: true,
    });
    kvStore.set(REDIS_KEYS.match(mBo1.matchId), JSON.stringify(mBo1));
    vi.spyOn(Date, 'now').mockReturnValue(mBo1.roundStartAt + 4300);
    const bo1End = await submitMatchRoundFinish({
      matchId: mBo1.matchId,
      userId: 't2_p1',
      round: 1,
      keyLog: makeCleanLog(26, 140, 100),
      falseStarted: false,
      timedOut: false,
    });
    expect(bo1End.ok).toBe(true);
    if (!bo1End.ok) return;
    expect(bo1End.match.status).toBe('finished');
    expect(bo1End.match.winnerUserId).toBe('t2_p1');

    // Bo5 going full 5 rounds (p1 wins R1, p2 wins R2, p1 wins R3, p2 wins R4, p1 wins R5)
    const mBo5 = buildLiveMatch({
      matchId: 'match_friend_bo5',
      nowMs: baseNow,
      mode: 'friend',
      seriesFormat: 5,
      againstBot: false,
    });
    kvStore.set(REDIS_KEYS.match(mBo5.matchId), JSON.stringify(mBo5));
    let curMatch = mBo5;
    const winners: Array<'t2_p1' | 't2_p2'> = ['t2_p1', 't2_p2', 't2_p1', 't2_p2', 't2_p1'];

    for (let r = 0; r < winners.length; r++) {
      const w = winners[r]!;
      const fastLog = makeCleanLog(26, 130, 100); // 3350ms
      const slowLog = makeCleanLog(26, 160, 100); // 4100ms
      vi.spyOn(Date, 'now').mockReturnValue(curMatch.roundStartAt + 4200);
      await submitMatchRoundFinish({
        matchId: mBo5.matchId,
        userId: 't2_p1',
        round: r + 1,
        keyLog: w === 't2_p1' ? fastLog : slowLog,
        falseStarted: false,
        timedOut: false,
      });
      const afterRound = await submitMatchRoundFinish({
        matchId: mBo5.matchId,
        userId: 't2_p2',
        round: r + 1,
        keyLog: w === 't2_p2' ? fastLog : slowLog,
        falseStarted: false,
        timedOut: false,
      });
      expect(afterRound.ok).toBe(true);
      if (!afterRound.ok) return;

      if (r < 4) {
        // Rounds 1->2, 2->3, 3->4, 4->5 MUST enter 30s break
        expect(afterRound.match.status).toBe('round-over');
        expect(afterRound.match.currentRound).toBe(r + 2);
        expect(afterRound.match.roundStartAt).toBe(0);
        const readyT = curMatch.roundStartAt + 7000;
        vi.spyOn(Date, 'now').mockReturnValue(readyT);
        await markMatchPlayerReady(mBo5.matchId, 't2_p1');
        const cd = await markMatchPlayerReady(mBo5.matchId, 't2_p2');
        expect(cd.ok).toBe(true);
        if (!cd.ok) return;
        expect(cd.match.status).toBe('countdown');
        curMatch = cd.match;
      } else {
        // Round 5 clinches -> straight to finished, NO break!
        expect(afterRound.match.status).toBe('finished');
        expect(afterRound.match.winnerUserId).toBe('t2_p1');
        expect(afterRound.match.scores).toEqual({ t2_p1: 3, t2_p2: 2 });
      }
    }

    vi.restoreAllMocks();
  });

  // ============================================================
  // 3. DAILY CUP SERVER ENGINE TESTS (Bo3, READY, 30s TIMEOUT, RELOAD, ANTI-CHEAT)
  // ============================================================

  it('cupEngine: R1 -> 30s break -> reload recovery -> Ready skips to 5s countdown -> R2 anti-cheat excludes break -> final round skips break', async () => {
    const {
      getActiveCupSessionForInit,
      joinTodaysCup,
      markCupMatchReady,
      startCupMatchSession,
      startCupRoundCountdown,
      submitCupRoundFinish,
      syncCupMatchSessionState,
    } = await import('../src/server/core/cupEngine');

    const dayKey = '2026-12-02';
    const dayStartUtc = Date.parse(`${dayKey}T00:00:00.000Z`);
    const signupTime = dayStartUtc + 60 * 60 * 1000; // 01:00 UTC (signup window)
    const groupsTime = dayStartUtc + 7 * 60 * 60 * 1000; // 07:00 UTC (inside +6h..+12h groups window)

    const profile = makeProfile('t2_p1', 'alice');
    const joined = await joinTodaysCup(dayKey, profile, signupTime);
    expect(joined.ok).toBe(true);

    // Sync into groups window and find alice's match
    const { getCupTournamentView } = await import('../src/server/core/cupEngine');
    const view = await getCupTournamentView(dayKey, profile.userId, groupsTime);
    expect(view.viewerActiveMatch).not.toBeNull();
    const cupMatchId = view.viewerActiveMatch!.matchId;

    // Start Cup match
    const started = await startCupMatchSession(dayKey, cupMatchId, profile, groupsTime);
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.session.sessionStatus).toBe('ready');
    expect(started.session.currentRound).toBe(1);

    // Start Round 1 countdown
    const r1Cd = await startCupRoundCountdown({
      dayKey,
      matchId: cupMatchId,
      round: 1,
      userId: profile.userId,
      nowMs: groupsTime + 1000,
    });
    expect(r1Cd.ok).toBe(true);
    if (!r1Cd.ok) return;
    expect(r1Cd.session.sessionStatus).toBe('countdown');
    const r1StartAt = r1Cd.session.roundStartAt!;

    // Finish Round 1 (fast clean run beats Cup ghost/bot)
    const r1Log = makeCleanLog(26, 130, 100); // 3350ms
    const r1DoneAt = r1StartAt + 3500;
    const afterR1 = await submitCupRoundFinish({
      dayKey,
      matchId: cupMatchId,
      round: 1,
      profile,
      keyLog: r1Log,
      falseStarted: false,
      timedOut: false,
      nowMs: r1DoneAt,
    });
    expect(afterR1.ok).toBe(true);
    if (!afterR1.ok) return;
    expect(afterR1.finished).toBe(false);
    expect(afterR1.session.sessionStatus).toBe('round-break');
    expect(afterR1.session.currentRound).toBe(2);
    expect(afterR1.session.breakDeadlineAt).toBe(r1DoneAt + 30_000);
    expect(afterR1.session.roundResults).toHaveLength(1);

    // Reload during Cup break -> getActiveCupSessionForInit returns active session in round-break!
    const resumed = await getActiveCupSessionForInit(profile.userId, dayKey, r1DoneAt + 10_000);
    expect(resumed).not.toBeNull();
    expect(resumed!.sessionStatus).toBe('round-break');
    expect(resumed!.currentRound).toBe(2);

    // Press Ready after 18 seconds in break -> skips straight to 5s countdown
    const readyAt = r1DoneAt + 18_000;
    const afterReady = await markCupMatchReady({
      dayKey,
      matchId: cupMatchId,
      userId: profile.userId,
      nowMs: readyAt,
    });
    expect(afterReady.ok).toBe(true);
    if (!afterReady.ok) return;
    expect(afterReady.session.sessionStatus).toBe('countdown');
    expect(afterReady.session.roundStartAt).toBe(readyAt + 5000);

    // Sub-1.5s cheated keyLog on Round 2 is STILL rejected!
    const r2StartAt = afterReady.session.roundStartAt!;
    const cheatR2 = await submitCupRoundFinish({
      dayKey,
      matchId: cupMatchId,
      round: 2,
      profile,
      keyLog: makeCleanLog(26, 40, 20), // 1020ms < 1500ms floor
      falseStarted: false,
      timedOut: false,
      nowMs: r2StartAt + 1100,
    });
    expect(cheatR2.ok).toBe(false);

    // Legit Round 2 clinching run (break time excluded from R2 timing!) -> skips break, finishes immediately!
    const afterR2 = await submitCupRoundFinish({
      dayKey,
      matchId: cupMatchId,
      round: 2,
      profile,
      keyLog: makeCleanLog(26, 130, 100), // 3350ms
      falseStarted: false,
      timedOut: false,
      nowMs: r2StartAt + 3500,
    });
    expect(afterR2.ok).toBe(true);
    if (!afterR2.ok) return;
    expect(afterR2.finished).toBe(true);
    expect(afterR2.finishResponse).toBeDefined();

    // Active Cup pointer cleared after finish
    const afterFinishResumed = await getActiveCupSessionForInit(profile.userId, dayKey, r2StartAt + 4000);
    expect(afterFinishResumed).toBeNull();

    // Also verify 30s timeout auto-starts 5s countdown in Cup for a second player
    const profile2 = makeProfile('t2_p2', 'bob');
    const dayKey2 = '2026-12-03';
    const d2Start = Date.parse(`${dayKey2}T00:00:00.000Z`);
    await joinTodaysCup(dayKey2, profile2, d2Start + 60 * 60 * 1000);
    const t2Base = d2Start + 7 * 60 * 60 * 1000 + 60_000; // 07:01 UTC (inside +6h..+12h groups window)
    const view2 = await getCupTournamentView(dayKey2, profile2.userId, t2Base);
    const match2Id = view2.viewerActiveMatch!.matchId;
    await startCupMatchSession(dayKey2, match2Id, profile2, t2Base);
    const cd2 = await startCupRoundCountdown({
      dayKey: dayKey2,
      matchId: match2Id,
      round: 1,
      userId: profile2.userId,
      nowMs: t2Base + 500,
    });
    if (!cd2.ok) return;
    const r1Done2 = cd2.session.roundStartAt! + 3500;
    await submitCupRoundFinish({
      dayKey: dayKey2,
      matchId: match2Id,
      round: 1,
      profile: profile2,
      keyLog: makeCleanLog(26, 130, 100),
      falseStarted: false,
      timedOut: false,
      nowMs: r1Done2,
    });
    const timedOutCup = await syncCupMatchSessionState(dayKey2, match2Id, profile2.userId, r1Done2 + 30_000);
    expect(timedOutCup.ok).toBe(true);
    if (!timedOutCup.ok) return;
    expect(timedOutCup.session.sessionStatus).toBe('countdown');
    expect(timedOutCup.session.roundStartAt).toBe(r1Done2 + 30_000 + 5000);
  });

  // ============================================================
  // 4. BOT DOJO SERVER ENGINE TESTS
  // ============================================================

  it('dojoEngine: R1 -> 30s break -> reload recovery -> Ready & 30s timeout -> final round skips break -> anti-cheat enforced', async () => {
    const {
      getActiveDojoSessionForInit,
      markBotDojoReady,
      startBotDojoRoundCountdown,
      startBotDojoSession,
      submitBotDojoRoundFinish,
      syncBotDojoSession,
    } = await import('../src/server/core/dojoEngine');

    const t0 = 1_770_050_000_000;
    const s0 = await startBotDojoSession({
      userId: 't2_p1',
      botId: 'bronze',
      sequenceMode: 'classic',
      seriesFormat: 3,
      nowMs: t0,
    });
    expect(s0.status).toBe('ready');
    expect(s0.currentRound).toBe(1);

    // Start R1
    const cd1 = await startBotDojoRoundCountdown({
      userId: 't2_p1',
      dojoId: s0.dojoId,
      round: 1,
      nowMs: t0 + 1000,
    });
    expect(cd1.ok).toBe(true);
    if (!cd1.ok) return;
    const r1Start = cd1.session.roundStartAt;

    // Finish R1 -> enters 30s break with bot auto-ready
    const r1DoneAt = r1Start + 3500;
    const afterR1 = await submitBotDojoRoundFinish({
      userId: 't2_p1',
      dojoId: s0.dojoId,
      round: 1,
      keyLog: makeCleanLog(26, 130, 100), // 3350ms easily beats bronze bot
      falseStarted: false,
      timedOut: false,
      nowMs: r1DoneAt,
    });
    expect(afterR1.ok).toBe(true);
    if (!afterR1.ok) return;
    expect(afterR1.finished).toBe(false);
    expect(afterR1.session.status).toBe('round-break');
    expect(afterR1.session.currentRound).toBe(2);
    expect(afterR1.session.breakDeadlineAt).toBe(r1DoneAt + 30_000);
    expect(afterR1.session.readyBy[s0.bot.id]).toBe(false);
    expect(afterR1.session.readyBy['t2_p1']).toBe(false);

    // Reload recovery restores right into break!
    const resumed = await getActiveDojoSessionForInit('t2_p1', r1DoneAt + 8000);
    expect(resumed).not.toBeNull();
    expect(resumed!.status).toBe('round-break');
    expect(resumed!.currentRound).toBe(2);

    // Press Ready -> immediately starts 5s countdown
    const readyAt = r1DoneAt + 14_000;
    const afterReady = await markBotDojoReady({
      userId: 't2_p1',
      dojoId: s0.dojoId,
      nowMs: readyAt,
    });
    expect(afterReady.ok).toBe(true);
    if (!afterReady.ok) return;
    expect(afterReady.session.status).toBe('countdown');
    expect(afterReady.session.roundStartAt).toBe(readyAt + 5000);

    // Sub-1.5s cheat on Round 2 rejected
    const r2Start = afterReady.session.roundStartAt;
    const cheat = await submitBotDojoRoundFinish({
      userId: 't2_p1',
      dojoId: s0.dojoId,
      round: 2,
      keyLog: makeCleanLog(26, 40, 20),
      falseStarted: false,
      timedOut: false,
      nowMs: r2Start + 1100,
    });
    expect(cheat.ok).toBe(false);

    // Legit R2 clinch -> straight to finished, no break, clears active session
    const afterR2 = await submitBotDojoRoundFinish({
      userId: 't2_p1',
      dojoId: s0.dojoId,
      round: 2,
      keyLog: makeCleanLog(26, 130, 100),
      falseStarted: false,
      timedOut: false,
      nowMs: r2Start + 3500,
    });
    expect(afterR2.ok).toBe(true);
    if (!afterR2.ok) return;
    expect(afterR2.finished).toBe(true);
    expect(afterR2.summary?.won).toBe(true);
    expect(afterR2.summary?.playerScore).toBe(2);
    expect(await getActiveDojoSessionForInit('t2_p1', r2Start + 4000)).toBeNull();

    // 30s timeout auto-starts 5s countdown in Dojo
    const s2 = await startBotDojoSession({
      userId: 't2_p2',
      botId: 'bronze',
      sequenceMode: 'classic',
      seriesFormat: 3,
      nowMs: t0,
    });
    const cd2 = await startBotDojoRoundCountdown({
      userId: 't2_p2',
      dojoId: s2.dojoId,
      round: 1,
      nowMs: t0 + 1000,
    });
    if (!cd2.ok) return;
    const r1Done2 = cd2.session.roundStartAt + 3500;
    await submitBotDojoRoundFinish({
      userId: 't2_p2',
      dojoId: s2.dojoId,
      round: 1,
      keyLog: makeCleanLog(26, 130, 100),
      falseStarted: false,
      timedOut: false,
      nowMs: r1Done2,
    });
    const timedOutDojo = await syncBotDojoSession('t2_p2', s2.dojoId, r1Done2 + 30_000);
    expect(timedOutDojo.ok).toBe(true);
    if (!timedOutDojo.ok) return;
    expect(timedOutDojo.session.status).toBe('countdown');
    expect(timedOutDojo.session.roundStartAt).toBe(r1Done2 + 30_000 + 5000);
  });

  // ============================================================
  // 5. SOLO CONTINUOUS MODE UNCHANGED (TRIPLE RUN & COUNTDOWN SPRINT)
  // ============================================================

  it('solo continuous modes (Triple Run 78 letters & Countdown Sprint 104 letters) remain single continuous runs with zero inter-round break', () => {
    const tripleSeq = generateSequence('classic', { seed: 'seed-triple', runs: 3 });
    expect(tripleSeq).toHaveLength(78);

    // Continuous 78-letter run validates as one single uninterrupted keyLog (no inter-round break)
    const tripleLog = makeCleanLog(78, 120, 100); // 9340ms total
    const validTriple = validateKeyLog({
      keyLog: tripleLog,
      expectedLength: 78,
      startedAtMs: 100_000,
      serverNowMs: 109_600,
      falseStarted: false,
    });
    expect(validTriple.valid).toBe(true);
    if (validTriple.valid) {
      expect(validTriple.timeMs).toBe(9340);
    }

    // Verify daily solo spec for triple-run & countdown-sprint keep continuous multi-run sequences with zero pauses
    const tripleSpec = getSoloChallengeByRuleId('solo:triple-run', '2026-12-02');
    expect(tripleSpec.kind).toBe('triple-run');
    expect(tripleSpec.runs).toBe(3);
    expect(generateSequence(tripleSpec.sequenceMode, { seed: 'seed-triple', runs: tripleSpec.runs })).toHaveLength(78);

    const countdownSpec = getSoloChallengeByRuleId('solo:countdown-sprint', '2026-12-02');
    expect(countdownSpec.kind).toBe('countdown-sprint');
    expect(countdownSpec.runs).toBe(4);
    expect(generateSequence(countdownSpec.sequenceMode, { seed: 'seed-cd', runs: countdownSpec.runs })).toHaveLength(104);
  });
});
