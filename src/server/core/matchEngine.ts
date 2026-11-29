import { realtime, redis } from '@devvit/web/server';
import { generateSmartBotRoundSchedule } from '../../shared/bots';
import { getUtcMonthKey, getYesterdayDayKey } from '../../shared/calendar';
import {
  GAME_CONFIG,
  LIVE_MATCH_CONFIG,
  getMatchRealtimeChannel,
} from '../../shared/config';
import { calculateEloDelta } from '../../shared/elo';
import {
  computeBo3WinningTimesSum,
  computeWinStreakBoardScore,
  resolveRoundOutcome,
} from '../../shared/scoring';
import { generateSequence, getDailyDuelRoundSequence } from '../../shared/sequences';
import { validateKeyLog } from '../../shared/validation';
import type {
  BotRoundSchedule,
  KeyLogEntry,
  MatchRoundSummary,
  MatchState,
  RoundSubmission,
} from '../../shared/types';
import { updateFlairAfterDailyCompletion } from './redditHelpers';
import {
  REDIS_KEYS,
  appendNormalizedRecentTime,
  applyDailyCompletionStreak,
  createRandomId,
  getProfile,
  getWinStreakProgress,
  incrementHumanWinsBoards,
  recordDuelDailyBoardEntry,
  recordFlaggedRun,
  saveWinStreakProgress,
  updateRankedRatingAndRecord,
} from './redisStore';

type InternalMatchState = MatchState & {
  rewardsApplied?: boolean | undefined;
};

type TransitionOutput = {
  match: MatchState;
  events: Array<
    | { type: 'round_result'; summary: MatchRoundSummary }
    | { type: 'round_ready' }
    | { type: 'match_result' }
    | { type: 'opponent_left'; userId: string }
  >;
  applyEndRewards: boolean;
  forfeitedBy?: string | undefined;
};

function computeBotCursorAtElapsed(schedule: BotRoundSchedule, elapsedMs: number): number {
  let cursor = 0;
  for (const ev of schedule.events) {
    if (ev.atMs > elapsedMs) break;
    if (ev.type === 'key') {
      cursor = Math.max(cursor, ev.index);
    }
  }
  return cursor;
}

function createBotSubmission(
  botUserId: string,
  match: MatchState,
  schedule: BotRoundSchedule,
  nowMs: number
): RoundSubmission {
  const finishedInLimit = schedule.totalMs <= match.roundLimitMs;
  const cursor = finishedInLimit
    ? match.letterCount
    : computeBotCursorAtElapsed(schedule, match.roundLimitMs);
  return {
    userId: botUserId,
    finished: finishedInLimit,
    validTimeMs: finishedInLimit ? schedule.totalMs : null,
    cursor,
    mistakes: schedule.mistakes,
    accuracyPct: schedule.accuracyPct,
    forfeited: false,
    unverified: false,
    submittedAtMs: nowMs,
  };
}

function advanceClockOnMatch(
  state: InternalMatchState,
  nowMs: number
): { next: InternalMatchState; events: TransitionOutput['events']; finalizedNow: boolean; forfeitedBy?: string } {
  const events: TransitionOutput['events'] = [];
  const match: InternalMatchState = {
    ...state,
    submissions: { ...state.submissions },
    scores: { ...state.scores },
    roundHistory: [...state.roundHistory],
    lastHeartbeatAt: { ...state.lastHeartbeatAt },
    lastProgressAt: { ...state.lastProgressAt },
    lastProgressIndex: { ...state.lastProgressIndex },
    botSchedules: state.botSchedules ? { ...state.botSchedules } : undefined,
  };

  if (match.status === 'finished') {
    return { next: match, events, finalizedNow: false };
  }

  if (match.status === 'round-over' && nowMs >= match.roundStartAt - LIVE_MATCH_CONFIG.countdownMs) {
    match.status = 'countdown';
  }

  if (match.status === 'countdown' && nowMs >= match.roundStartAt) {
    match.status = 'racing';
  }

  // Evaluate Smart Bot & disconnect / timeout rules while round clock is active
  if (match.status === 'racing' && nowMs >= match.roundStartAt) {
    const elapsedSinceGo = nowMs - match.roundStartAt;

    for (const p of match.players) {
      if (match.submissions[p.userId]) continue;

      if (p.isBot) {
        let sched = match.botSchedules?.[match.currentRound];
        if (!sched) {
          const p0 = match.players[0];
          sched = generateSmartBotRoundSchedule({
            roundNumber: match.currentRound,
            recentTimesMsPerLetter: p0.recentTimes ?? [],
            letterCount: match.letterCount,
            sequenceMode: match.sequenceMode,
            seed: `${match.roundSeed}:bot`,
          });
          match.botSchedules = { ...(match.botSchedules ?? {}), [match.currentRound]: sched };
        }
        if (elapsedSinceGo >= sched.totalMs || elapsedSinceGo >= match.roundLimitMs) {
          match.submissions[p.userId] = createBotSubmission(p.userId, match, sched, nowMs);
        }
        continue;
      }

      const lastSeen = Math.max(
        match.roundStartAt,
        match.lastHeartbeatAt[p.userId] ?? match.roundStartAt,
        match.lastProgressAt[p.userId] ?? 0
      );
      const silentFor = nowMs - lastSeen;

      if (silentFor >= LIVE_MATCH_CONFIG.matchDisconnectForfeitMs) {
        const opponent = match.players.find((x) => x.userId !== p.userId);
        match.status = 'finished';
        match.winnerUserId = opponent?.userId ?? null;
        match.reason = 'opponent-disconnected';
        match.updatedAt = nowMs;
        events.push({ type: 'opponent_left', userId: p.userId });
        events.push({ type: 'match_result' });
        return {
          next: match,
          events,
          finalizedNow: !match.rewardsApplied,
          forfeitedBy: p.userId,
        };
      }

      if (silentFor >= LIVE_MATCH_CONFIG.roundDisconnectLoseMs) {
        match.submissions[p.userId] = {
          userId: p.userId,
          finished: false,
          validTimeMs: null,
          cursor: match.lastProgressIndex[p.userId] ?? 0,
          mistakes: 0,
          accuracyPct: 100,
          forfeited: true,
          unverified: false,
          submittedAtMs: nowMs,
        };
      }
    }

    // Round hard cutoff + grace
    if (elapsedSinceGo >= match.roundLimitMs + LIVE_MATCH_CONFIG.roundResolutionGraceMs) {
      for (const p of match.players) {
        if (!match.submissions[p.userId]) {
          match.submissions[p.userId] = {
            userId: p.userId,
            finished: false,
            validTimeMs: null,
            cursor: match.lastProgressIndex[p.userId] ?? 0,
            mistakes: 0,
            accuracyPct: 100,
            forfeited: false,
            unverified: false,
            submittedAtMs: nowMs,
          };
        }
      }
    }
  }

  const p0 = match.players[0];
  const p1 = match.players[1];
  const subA = match.submissions[p0.userId];
  const subB = match.submissions[p1.userId];

  if (subA && subB && match.status === 'racing') {
    const resolution = resolveRoundOutcome(subA, subB);
    const roundSummary: MatchRoundSummary = {
      roundNumber: match.currentRound,
      winnerUserId: resolution.winnerUserId,
      replayed: resolution.replayed,
      sequenceMode: match.sequenceMode,
      letterCount: match.letterCount,
      players: {
        [p0.userId]: subA,
        [p1.userId]: subB,
      },
    };
    match.roundHistory.push(roundSummary);

    if (resolution.winnerUserId && !resolution.replayed) {
      match.scores[resolution.winnerUserId] = (match.scores[resolution.winnerUserId] ?? 0) + 1;
    }

    events.push({ type: 'round_result', summary: roundSummary });

    const winsNeeded = match.seriesFormat === 1 ? 1 : Math.ceil(match.seriesFormat / 2);
    const s0 = match.scores[p0.userId] ?? 0;
    const s1 = match.scores[p1.userId] ?? 0;

    if (s0 >= winsNeeded || s1 >= winsNeeded) {
      match.status = 'finished';
      match.winnerUserId = s0 >= winsNeeded ? p0.userId : p1.userId;
      match.updatedAt = nowMs;
      events.push({ type: 'match_result' });
      return {
        next: match,
        events,
        finalizedNow: !match.rewardsApplied,
      };
    }

    // Advance to next round (or replay same round number on exact tie)
    const nextRound = resolution.replayed ? match.currentRound : match.currentRound + 1;
    const replaySuffix = resolution.replayed ? `-rep${match.roundHistory.length}` : '';
    const nextRoundSeed = `${match.dayKey}:${match.matchId}:${nextRound}${replaySuffix}`;
    const nextSeq =
      match.mode === 'duel-daily' && match.duelKind
        ? getDailyDuelRoundSequence(match.dayKey, match.duelKind, match.matchId, nextRound)
        : generateSequence(match.sequenceMode, {
            seed: match.sequenceMode === 'shuffled' ? nextRoundSeed : undefined,
            runs: match.runs,
          });

    match.status = 'round-over';
    match.currentRound = nextRound;
    match.roundSeed = nextRoundSeed;
    match.sequence = nextSeq;
    match.submissions = {};
    match.lastProgressIndex = { [p0.userId]: 0, [p1.userId]: 0 };
    match.roundStartAt =
      nowMs + LIVE_MATCH_CONFIG.nextRoundDelayMs + LIVE_MATCH_CONFIG.countdownMs;
    match.lastHeartbeatAt = {
      [p0.userId]: match.roundStartAt,
      [p1.userId]: match.roundStartAt,
    };

    if (p1.isBot) {
      const botSched = generateSmartBotRoundSchedule({
        roundNumber: nextRound,
        recentTimesMsPerLetter: p0.recentTimes ?? [],
        letterCount: match.letterCount,
        sequenceMode: match.sequenceMode,
        seed: `${nextRoundSeed}:bot`,
      });
      match.botSchedules = { ...(match.botSchedules ?? {}), [nextRound]: botSched };
    }

    match.updatedAt = nowMs;
    events.push({ type: 'round_ready' });
  }

  return { next: match, events, finalizedNow: false };
}

async function mutateMatchAtomic(
  matchId: string,
  mutator: (current: InternalMatchState, nowMs: number) => TransitionOutput | null
): Promise<TransitionOutput | null> {
  const key = REDIS_KEYS.match(matchId);

  for (let attempt = 0; attempt < 5; attempt++) {
    const txn = await redis.watch(key);
    const raw = await redis.get(key);
    if (!raw) {
      await txn.unwatch();
      return null;
    }

    const current = JSON.parse(raw) as InternalMatchState;
    const nowMs = Date.now();
    const out = mutator(current, nowMs);
    if (!out) {
      await txn.unwatch();
      return null;
    }

    const toSave: InternalMatchState = {
      ...out.match,
      rewardsApplied: out.applyEndRewards || current.rewardsApplied ? true : undefined,
    };

    await txn.multi();
    await txn.set(key, JSON.stringify(toSave), {
      expiration: new Date(nowMs + LIVE_MATCH_CONFIG.matchRedisTtlSec * 1000),
    });
    const execResult = await txn.exec();
    if (execResult) {
      if (out.applyEndRewards) {
        const finalized = await applyMatchCompletionRewards(toSave);
        // Re-save enriched match (eloChanges, dailyCompletedBy, streakUpdate)
        await redis.set(key, JSON.stringify(finalized), {
          expiration: new Date(nowMs + LIVE_MATCH_CONFIG.matchRedisTtlSec * 1000),
        });
        out.match = finalized;
      }
      await emitMatchEvents(out);
      return out;
    }
  }

  return null;
}

async function emitMatchEvents(out: TransitionOutput): Promise<void> {
  const channel = getMatchRealtimeChannel(out.match.matchId);
  for (const ev of out.events) {
    if (ev.type === 'round_result') {
      await realtime.send(channel, {
        type: 'round_result',
        matchId: out.match.matchId,
        summary: ev.summary,
        match: sanitizeMatchForClient(out.match),
      });
    } else if (ev.type === 'round_ready') {
      await realtime.send(channel, {
        type: 'round_ready',
        matchId: out.match.matchId,
        round: out.match.currentRound,
        sequence: out.match.sequence,
        serverStartAt: out.match.roundStartAt,
        roundLimitMs: out.match.roundLimitMs,
        runs: out.match.runs,
      });
    } else if (ev.type === 'opponent_left') {
      await realtime.send(channel, {
        type: 'opponent_left',
        matchId: out.match.matchId,
        userId: ev.userId,
        match: sanitizeMatchForClient(out.match),
      });
    } else if (ev.type === 'match_result') {
      await realtime.send(channel, {
        type: 'match_result',
        matchId: out.match.matchId,
        match: sanitizeMatchForClient(out.match),
      });
    }
  }
}

async function applyMatchCompletionRewards(
  match: InternalMatchState
): Promise<InternalMatchState> {
  const nowMs = Date.now();
  const winnerId = match.winnerUserId;
  const p0 = match.players[0];
  const p1 = match.players[1];
  const hasBot = p0.isBot || p1.isBot;
  const monthKey = getUtcMonthKey(match.dayKey);
  const yesterdayKey = getYesterdayDayKey(match.dayKey);

  // Release user active match locks so they can re-queue immediately ("Next opponent")
  await Promise.all(
    match.players
      .filter((p) => !p.isBot)
      .map((p) => redis.del(REDIS_KEYS.userMatch(p.userId)))
  );

  // Store recent normalized valid times for Smart Bot calibration
  for (const p of match.players) {
    if (p.isBot) continue;
    for (const roundSummary of match.roundHistory) {
      const sub = roundSummary.players[p.userId];
      if (sub && sub.finished && sub.validTimeMs !== null && !sub.unverified) {
        await appendNormalizedRecentTime(p.userId, sub.validTimeMs, roundSummary.letterCount);
      }
    }
  }

  // Friend Duel has zero board/rating effects
  if (match.mode === 'friend' || !winnerId) {
    return match;
  }

  // Human vs Human wins count toward Wins Today & Wins This Month (Spec Section 6 & 7)
  if (!hasBot) {
    await incrementHumanWinsBoards(winnerId, match.dayKey, monthKey);
  }

  // Ranked 1v1 Elo (human-vs-human only; Smart Bot fallback stays unranked)
  if (match.mode === 'ranked' && !match.unrankedBotFallback && !hasBot) {
    const [prof0, prof1] = await Promise.all([getProfile(p0.userId), getProfile(p1.userId)]);
    if (prof0 && prof1) {
      const p0Won = winnerId === p0.userId;
      const matches0 = prof0.rankedWins + prof0.rankedLosses;
      const matches1 = prof1.rankedWins + prof1.rankedLosses;
      const delta0 = calculateEloDelta(prof0.rating, prof1.rating, p0Won, matches0);
      const delta1 = calculateEloDelta(prof1.rating, prof0.rating, !p0Won, matches1);
      const after0 = Math.max(100, prof0.rating + delta0);
      const after1 = Math.max(100, prof1.rating + delta1);

      await Promise.all([
        updateRankedRatingAndRecord(p0.userId, after0, p0Won),
        updateRankedRatingAndRecord(p1.userId, after1, !p0Won),
      ]);

      match.eloChanges = {
        [p0.userId]: { before: prof0.rating, after: after0, delta: after0 - prof0.rating },
        [p1.userId]: { before: prof1.rating, after: after1, delta: after1 - prof1.rating },
      };
    }
    return match;
  }

  // 1v1 Daily challenges (bot fallback STILL counts toward 1v1 daily!)
  if (match.mode === 'duel-daily') {
    const dailyCompletedBy: NonNullable<MatchState['dailyCompletedBy']> = {};

    if (match.duelKind === 'win-streak') {
      // Update daily Win Streak state for every human player in this 1-round duel
      for (const p of match.players) {
        if (p.isBot) continue;
        const alreadyDone = await redis.get(REDIS_KEYS.duelDone(match.dayKey, p.userId));
        const prog = await getWinStreakProgress(match.dayKey, p.userId);
        const wonThisGame = p.userId === winnerId;
        const lastRound = match.roundHistory[match.roundHistory.length - 1];
        const sub = lastRound?.players[p.userId];
        const gameTimeMs = sub?.validTimeMs ?? match.roundLimitMs;
        const anyUnverified = match.roundHistory.some((r) => Boolean(r.players[p.userId]?.unverified));

        if (!alreadyDone) {
          if (wonThisGame) {
            const nextGames = prog.gamesPlayed + 1;
            const nextCount = prog.streakCount + 1;
            const nextTimes = [...prog.streakTimesMs, gameTimeMs];
            const updatedProg = {
              streakCount: nextCount,
              gamesPlayed: nextGames,
              streakTimesMs: nextTimes,
              clean: prog.clean && nextGames === nextCount,
            };
            await saveWinStreakProgress(match.dayKey, p.userId, updatedProg);

            if (nextCount >= 3) {
              const lastThree = nextTimes.slice(-3);
              const sumMs = computeBo3WinningTimesSum(lastThree);
              const isClean = updatedProg.clean && nextGames === 3;
              const score = computeWinStreakBoardScore(isClean, sumMs);

              const boardRes = await recordDuelDailyBoardEntry({
                userId: p.userId,
                dayKey: match.dayKey,
                boardScore: score,
                officialTimeMs: sumMs,
                streakCount: 3,
                streakGamesPlayed: nextGames,
                streakTimesMs: lastThree,
                streakClean: isClean,
                unverified: anyUnverified,
                nowMs,
              });

              const streakRes = await applyDailyCompletionStreak(
                p.userId,
                match.dayKey,
                yesterdayKey
              );
              match.streakUpdate = {
                streak: streakRes.streak,
                bestStreak: streakRes.bestStreak,
              };

              if (anyUnverified) {
                await recordFlaggedRun({
                  id: createRandomId('flag'),
                  userId: p.userId,
                  username: p.username,
                  mode: 'duel-daily',
                  dayKey: match.dayKey,
                  timeMs: sumMs,
                  equivalent26Ms: Math.round(sumMs / 3),
                  letterCount: match.letterCount * 3,
                  scoreValue: score,
                  boardKey: REDIS_KEYS.lbDuel(match.dayKey),
                  lockKey: REDIS_KEYS.duelDone(match.dayKey, p.userId),
                  matchId: match.matchId,
                  createdAt: nowMs,
                  status: 'pending',
                });
              } else {
                await updateFlairAfterDailyCompletion({
                  userId: p.userId,
                  username: p.username,
                  dayKey: match.dayKey,
                  streak: streakRes.streak,
                });
              }

              dailyCompletedBy[p.userId] = {
                officialTimeMs: sumMs,
                rank: boardRes.rank,
                totalPlayers: boardRes.totalPlayers,
                percentileFaster: boardRes.percentileFaster,
                streakCount: 3,
                streakClean: isClean,
              };
            } else {
              dailyCompletedBy[p.userId] = {
                officialTimeMs: null,
                rank: null,
                totalPlayers: 0,
                percentileFaster: null,
                streakCount: nextCount,
                streakClean: updatedProg.clean,
              };
            }
          } else {
            // Loss resets streak to 0 and forfeits "clean" status for today
            await saveWinStreakProgress(match.dayKey, p.userId, {
              streakCount: 0,
              gamesPlayed: prog.gamesPlayed + 1,
              streakTimesMs: [],
              clean: false,
            });
            dailyCompletedBy[p.userId] = {
              officialTimeMs: null,
              rank: null,
              totalPlayers: 0,
              percentileFaster: null,
              streakCount: 0,
              streakClean: false,
            };
          }
        }
      }
      match.dailyCompletedBy = dailyCompletedBy;
      return match;
    }

    // Indexes 0..2: Best-of-3 match winner records FIRST match win of the day
    const winnerParticipant = match.players.find((p) => p.userId === winnerId);
    if (winnerParticipant && !winnerParticipant.isBot) {
      const alreadyDone = await redis.get(REDIS_KEYS.duelDone(match.dayKey, winnerId));
      if (!alreadyDone) {
        const wonTimes = match.roundHistory
          .filter((r) => !r.replayed && r.winnerUserId === winnerId)
          .map((r) => r.players[winnerId]?.validTimeMs ?? match.roundLimitMs);
        const sumMs = computeBo3WinningTimesSum(wonTimes);
        const anyUnverified = match.roundHistory.some(
          (r) => r.winnerUserId === winnerId && Boolean(r.players[winnerId]?.unverified)
        );

        const boardRes = await recordDuelDailyBoardEntry({
          userId: winnerId,
          dayKey: match.dayKey,
          boardScore: sumMs,
          officialTimeMs: sumMs,
          streakCount: 0,
          streakGamesPlayed: 1,
          streakTimesMs: wonTimes,
          streakClean: true,
          unverified: anyUnverified,
          nowMs,
        });

        const streakRes = await applyDailyCompletionStreak(winnerId, match.dayKey, yesterdayKey);
        match.streakUpdate = {
          streak: streakRes.streak,
          bestStreak: streakRes.bestStreak,
        };

        if (anyUnverified) {
          await recordFlaggedRun({
            id: createRandomId('flag'),
            userId: winnerId,
            username: winnerParticipant.username,
            mode: 'duel-daily',
            dayKey: match.dayKey,
            timeMs: sumMs,
            equivalent26Ms: Math.round((sumMs / Math.max(1, wonTimes.length) * GAME_CONFIG.alphabetLength) / match.letterCount),
            letterCount: match.letterCount,
            scoreValue: sumMs,
            boardKey: REDIS_KEYS.lbDuel(match.dayKey),
            lockKey: REDIS_KEYS.duelDone(match.dayKey, winnerId),
            matchId: match.matchId,
            createdAt: nowMs,
            status: 'pending',
          });
        } else {
          await updateFlairAfterDailyCompletion({
            userId: winnerId,
            username: winnerParticipant.username,
            dayKey: match.dayKey,
            streak: streakRes.streak,
          });
        }

        dailyCompletedBy[winnerId] = {
          officialTimeMs: sumMs,
          rank: boardRes.rank,
          totalPlayers: boardRes.totalPlayers,
          percentileFaster: boardRes.percentileFaster,
          streakCount: 0,
          streakClean: true,
        };
      }
    }

    match.dailyCompletedBy = dailyCompletedBy;
  }

  return match;
}

/**
 * Keeps bot current-round event timeline read-only for smooth visual ghost rendering
 * without exposing future-round schedules or mutating server outcome authority.
 */
export function sanitizeMatchForClient(match: MatchState): MatchState {
  const currentBotSched = match.botSchedules?.[match.currentRound];
  const safeSchedules = currentBotSched ? { [match.currentRound]: currentBotSched } : undefined;
  return {
    ...match,
    botSchedules: safeSchedules,
  };
}

export async function fetchSyncedMatchState(matchId: string): Promise<MatchState | null> {
  const out = await mutateMatchAtomic(matchId, (current, nowMs) => {
    const res = advanceClockOnMatch(current, nowMs);
    return {
      match: res.next,
      events: res.events,
      applyEndRewards: res.finalizedNow,
      forfeitedBy: res.forfeitedBy,
    };
  });
  return out ? sanitizeMatchForClient(out.match) : null;
}

export async function relayMatchProgress(
  matchId: string,
  userId: string,
  rawIndex: number
): Promise<boolean> {
  const index = Math.max(0, Math.floor(rawIndex));
  const out = await mutateMatchAtomic(matchId, (current, nowMs) => {
    if (!current.playerIds.includes(userId)) return null;
    const clamped = Math.min(current.letterCount, index);
    const prevIdx = current.lastProgressIndex[userId] ?? 0;
    const updated: InternalMatchState = {
      ...current,
      lastProgressAt: { ...current.lastProgressAt, [userId]: nowMs },
      lastHeartbeatAt: { ...current.lastHeartbeatAt, [userId]: nowMs },
      lastProgressIndex: { ...current.lastProgressIndex, [userId]: Math.max(prevIdx, clamped) },
      updatedAt: nowMs,
    };
    const res = advanceClockOnMatch(updated, nowMs);
    return {
      match: res.next,
      events: res.events,
      applyEndRewards: res.finalizedNow,
      forfeitedBy: res.forfeitedBy,
    };
  });

  if (!out) return false;
  await realtime.send(getMatchRealtimeChannel(matchId), {
    type: 'progress',
    matchId,
    round: out.match.currentRound,
    userId,
    index: out.match.lastProgressIndex[userId] ?? index,
  });
  return true;
}

export async function recordMatchHeartbeat(
  matchId: string,
  userId: string
): Promise<MatchState | null> {
  const out = await mutateMatchAtomic(matchId, (current, nowMs) => {
    if (!current.playerIds.includes(userId)) return null;
    const updated: InternalMatchState = {
      ...current,
      lastHeartbeatAt: { ...current.lastHeartbeatAt, [userId]: nowMs },
    };
    const res = advanceClockOnMatch(updated, nowMs);
    return {
      match: res.next,
      events: res.events,
      applyEndRewards: res.finalizedNow,
      forfeitedBy: res.forfeitedBy,
    };
  });
  return out ? sanitizeMatchForClient(out.match) : null;
}

export async function submitMatchRoundFinish(params: {
  matchId: string;
  userId: string;
  round: number;
  keyLog: KeyLogEntry[];
  falseStarted: boolean;
  timedOut: boolean;
}): Promise<{ ok: true; match: MatchState } | { ok: false; error: string }> {
  const rawMatch = await redis.get(REDIS_KEYS.match(params.matchId));
  if (!rawMatch) {
    return { ok: false, error: 'Match not found.' };
  }
  const peek = JSON.parse(rawMatch) as MatchState;
  const nowMs = Date.now();

  if (!peek.playerIds.includes(params.userId)) {
    return { ok: false, error: 'You are not a participant in this match.' };
  }

  const allowIncomplete = params.timedOut || nowMs >= peek.roundStartAt + peek.roundLimitMs;
  const validation = validateKeyLog({
    keyLog: params.keyLog,
    expectedLength: peek.letterCount,
    startedAtMs: peek.roundStartAt,
    serverNowMs: nowMs,
    falseStarted: params.falseStarted,
    allowIncomplete,
  });

  if (!validation.valid) {
    return { ok: false, error: `Rejected keyLog: ${validation.reason}` };
  }

  const out = await mutateMatchAtomic(params.matchId, (current, atomicNow) => {
    if (current.status === 'finished') {
      return { match: current, events: [], applyEndRewards: false };
    }
    if (params.round !== current.currentRound) {
      return { match: current, events: [], applyEndRewards: false };
    }
    if (current.submissions[params.userId]) {
      return { match: current, events: [], applyEndRewards: false };
    }

    const finishedWithinLimit =
      validation.completed &&
      validation.timeMs !== null &&
      validation.timeMs <= current.roundLimitMs;

    const submission: RoundSubmission = {
      userId: params.userId,
      finished: finishedWithinLimit,
      validTimeMs: finishedWithinLimit ? validation.timeMs : null,
      cursor: validation.reachedIndex,
      mistakes: validation.mistakesInLog,
      accuracyPct: validation.accuracyPct,
      forfeited: false,
      unverified: validation.flaggedUnverified,
      submittedAtMs: atomicNow,
    };

    const nextState: InternalMatchState = {
      ...current,
      status: current.status === 'countdown' ? 'racing' : current.status,
      submissions: { ...current.submissions, [params.userId]: submission },
      lastHeartbeatAt: { ...current.lastHeartbeatAt, [params.userId]: atomicNow },
      lastProgressAt: { ...current.lastProgressAt, [params.userId]: atomicNow },
      lastProgressIndex: { ...current.lastProgressIndex, [params.userId]: validation.reachedIndex },
      updatedAt: atomicNow,
    };

    const res = advanceClockOnMatch(nextState, atomicNow);
    return {
      match: res.next,
      events: res.events,
      applyEndRewards: res.finalizedNow,
      forfeitedBy: res.forfeitedBy,
    };
  });

  if (!out) {
    return { ok: false, error: 'Unable to record round finish.' };
  }

  return { ok: true, match: sanitizeMatchForClient(out.match) };
}

export async function forfeitActiveMatch(
  matchId: string,
  userId: string
): Promise<MatchState | null> {
  const out = await mutateMatchAtomic(matchId, (current, nowMs) => {
    if (!current.playerIds.includes(userId) || current.status === 'finished') {
      return { match: current, events: [], applyEndRewards: false };
    }
    const opponent = current.players.find((p) => p.userId !== userId);
    const updated: InternalMatchState = {
      ...current,
      status: 'finished',
      winnerUserId: opponent?.userId ?? null,
      reason: 'player-forfeit',
      updatedAt: nowMs,
    };
    return {
      match: updated,
      events: [
        { type: 'opponent_left', userId },
        { type: 'match_result' },
      ],
      applyEndRewards: !current.rewardsApplied,
      forfeitedBy: userId,
    };
  });
  return out ? sanitizeMatchForClient(out.match) : null;
}
