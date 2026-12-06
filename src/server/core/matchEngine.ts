import { realtime, redis } from '@devvit/web/server';
import { generateSmartBotRoundSchedule } from '../../shared/bots';
import { getUtcDayKey, getUtcMonthKey, getYesterdayDayKey } from '../../shared/calendar';
import {
  ELO_CONFIG,
  GAME_CONFIG,
  LIVE_MATCH_CONFIG,
  getMatchRealtimeChannel,
} from '../../shared/config';
import {
  calculateRankedEloOutcome,
  getTierInfo,
  getTierOrderIndex,
  isPlaced,
} from '../../shared/elo';
import {
  advanceReadyAndCountdownState,
  createInterRoundBreakState,
  markPlayerPresenceInState,
  markPlayerReadyInState,
  resolveForfeitState,
} from '../../shared/readyStateMachine';
import {
  computeBo3WinningTimesSum,
  computeWinStreakBoardScore,
  resolveRoundOutcome,
} from '../../shared/scoring';
import { generateSequence, getDailyDuelRoundSequence } from '../../shared/sequences';
import { validateKeyLog } from '../../shared/validation';
import type {
  BotRoundSchedule,
  EloChangeSummary,
  KeyLogEntry,
  MatchEmote,
  MatchRoundSummary,
  MatchState,
  RaceInputMode,
  RoundSubmission,
} from '../../shared/types';
import {
  syncPinnedResultsAfterDailyFinish,
  syncUserRankedAndCupFlair,
  updateFlairAfterDailyCompletion,
} from './redditHelpers';
import { buildInitialMatchState, requeueParticipantAfterCancel } from './matchmaking';
import { extractOffsetsFromKeyLog } from '../../shared/ghosts';
import {
  REDIS_KEYS,
  appendNormalizedRecentTime,
  appendProfileRecentMatch,
  applyDailyCompletionStreak,
  createRandomId,
  getProfile,
  getWinStreakProgress,
  incrementHumanWinsBoards,
  markPlayerRacedToday,
  recordDuelDailyBoardEntry,
  recordFlaggedRun,
  recordProfileModePb,
  saveUserRulePbGhostIfFaster,
  saveWinStreakProgress,
  updateRankedRatingAndRecord,
} from './redisStore';

type InternalMatchState = MatchState & {
  rewardsApplied?: boolean | undefined;
};

type TransitionOutput = {
  match: MatchState;
  events: Array<
    | { type: 'player_ready'; userId: string }
    | { type: 'countdown_start'; round: number; serverStartAt: number }
    | { type: 'match_cancelled'; reason: string }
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

export function advanceClockOnMatch(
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

  if (match.status === 'finished' || match.status === 'cancelled') {
    return { next: match, events, finalizedNow: false };
  }

  // Detect opponent leaving / disconnecting during the inter-round break
  if (match.status === 'round-over' && match.roundStartAt <= 0) {
    for (const p of match.players) {
      if (p.isBot) continue;
      const lastSeen = Math.max(
        match.createdAt,
        match.lastHeartbeatAt[p.userId] ?? 0,
        match.lastProgressAt[p.userId] ?? 0
      );
      const silentFor = nowMs - lastSeen;
      if (silentFor >= LIVE_MATCH_CONFIG.matchDisconnectForfeitMs) {
        const opp = match.players.find((x) => x.userId !== p.userId);
        const oppAlive =
          Boolean(opp?.isBot) ||
          (opp
            ? nowMs -
                Math.max(
                  match.createdAt,
                  match.lastHeartbeatAt[opp.userId] ?? 0,
                  match.lastProgressAt[opp.userId] ?? 0
                ) <
              LIVE_MATCH_CONFIG.matchDisconnectForfeitMs
            : false);
        if (opp && oppAlive) {
          match.status = 'finished';
          match.winnerUserId = opp.userId;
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
      }
    }
  }

  const prevStatus = match.status;
  const phaseRes = advanceReadyAndCountdownState({
    state: {
      status: match.status,
      playerIds: match.playerIds,
      readyBy: match.readyBy,
      awayBy: match.awayBy,
      awayDeadlineAt: match.awayDeadlineAt,
      ...(match.botReadyAt ? { botReadyAtByUser: match.botReadyAt } : {}),
      readyDeadlineAt: match.readyDeadlineAt,
      roundStartAt: match.roundStartAt,
    },
    nowMs,
  });
  match.readyBy = phaseRes.readyBy;

  if (phaseRes.status === 'cancelled') {
    const presentHumans = match.players
      .filter((p) => !p.isBot && !match.awayBy?.[p.userId] && Boolean(match.readyBy[p.userId]))
      .map((p) => p.userId);
    const nonAwayHumans =
      presentHumans.length > 0
        ? presentHumans
        : match.players.filter((p) => !p.isBot && !match.awayBy?.[p.userId]).map((p) => p.userId);
    match.status = 'cancelled';
    match.winnerUserId = null;
    match.reason = phaseRes.cancelReason ?? 'ready-timeout';
    if (
      nonAwayHumans.length > 0 &&
      !match.players.every((p) => p.isBot || match.awayBy?.[p.userId])
    ) {
      match.requeueUserIds = nonAwayHumans;
    }
    match.updatedAt = nowMs;
    events.push({
      type: 'match_cancelled',
      reason: match.reason === 'away-timeout' ? 'Opponent stayed away' : "Opponent didn't show up",
    });
    return { next: match, events, finalizedNow: true };
  }

  if (
    (prevStatus === 'ready-check' || prevStatus === 'round-over') &&
    phaseRes.status === 'countdown'
  ) {
    match.status = 'countdown';
    match.roundStartAt = phaseRes.roundStartAt;
    for (const pid of match.playerIds) {
      match.lastHeartbeatAt[pid] = phaseRes.roundStartAt;
      match.lastProgressAt[pid] = phaseRes.roundStartAt;
    }
    events.push({
      type: 'countdown_start',
      round: match.currentRound,
      serverStartAt: match.roundStartAt,
    });
  } else {
    match.status = phaseRes.status;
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
      match.rematchDeadlineAt = nowMs + LIVE_MATCH_CONFIG.rematchWindowMs;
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

    const breakState = createInterRoundBreakState({
      playerIds: match.playerIds,
      botUserIds: match.players.filter((p) => p.isBot).map((p) => p.userId),
      nowMs,
      breakDurationMs: LIVE_MATCH_CONFIG.interRoundBreakMs,
    });

    match.status = breakState.status;
    match.readyBy = breakState.readyBy;
    match.botReadyAt = breakState.botReadyAtByUser;
    match.readyDeadlineAt = breakState.readyDeadlineAt;
    match.currentRound = nextRound;
    match.roundSeed = nextRoundSeed;
    match.sequence = nextSeq;
    match.letterCount = nextSeq.length;
    match.submissions = {};
    match.lastProgressIndex = { [p0.userId]: 0, [p1.userId]: 0 };
    match.roundStartAt = 0;
    match.lastHeartbeatAt = {
      [p0.userId]: nowMs,
      [p1.userId]: nowMs,
    };
    match.lastProgressAt = {
      [p0.userId]: nowMs,
      [p1.userId]: nowMs,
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
    if (ev.type === 'player_ready') {
      await realtime.send(channel, {
        type: 'player_ready',
        matchId: out.match.matchId,
        userId: ev.userId,
        match: sanitizeMatchForClient(out.match),
      });
    } else if (ev.type === 'countdown_start') {
      await realtime.send(channel, {
        type: 'countdown_start',
        matchId: out.match.matchId,
        round: ev.round,
        serverStartAt: ev.serverStartAt,
        match: sanitizeMatchForClient(out.match),
      });
    } else if (ev.type === 'match_cancelled') {
      await realtime.send(channel, {
        type: 'match_cancelled',
        matchId: out.match.matchId,
        reason: ev.reason,
        match: sanitizeMatchForClient(out.match),
      });
    } else if (ev.type === 'round_result') {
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
        match: sanitizeMatchForClient(out.match),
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

  // Release active match locks & remove from live counter immediately
  await Promise.all([
    redis.zRem(REDIS_KEYS.activeMatches, [match.matchId]),
    ...match.players
      .filter((p) => !p.isBot)
      .map((p) => redis.del(REDIS_KEYS.userMatch(p.userId))),
  ]);

  if (match.status === 'cancelled') {
    if (
      match.requeueUserIds?.length &&
      (match.queueOrigin === 'ranked' || match.queueOrigin === 'duel-daily')
    ) {
      for (const p of match.players) {
        if (!p.isBot && match.requeueUserIds.includes(p.userId)) {
          await requeueParticipantAfterCancel({
            participant: p,
            queue: match.queueOrigin,
            dayKey: match.dayKey,
          });
        }
      }
    }
    return match;
  }

  await Promise.all(
    match.players
      .filter((p) => !p.isBot)
      .map((p) => markPlayerRacedToday(match.dayKey, p.userId))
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

  // Human wins in official Ranked 1v1 and Daily 1v1 count toward Wins Today & Wins This Month (Bots never appear on boards)
  const winnerParticipant = match.players.find((p) => p.userId === winnerId);
  if (winnerParticipant && !winnerParticipant.isBot && !match.unrankedBotFallback) {
    await incrementHumanWinsBoards(winnerId, match.dayKey, monthKey);
  }

  // Ranked 1v1 Elo (human vs human at full K; vs bot at half K below 1500, 0 Elo at 1500+)
  if (match.mode === 'ranked') {
    const eloChanges: Record<string, EloChangeSummary> = {};
    const loserId = p0.userId === winnerId ? p1.userId : p0.userId;
    const winnerScore = match.scores[winnerId] ?? 0;
    const loserScore = match.scores[loserId] ?? 0;
    const winsNeeded = Math.ceil(match.seriesFormat / 2);
    const isSweep =
      winsNeeded >= 2 &&
      winnerScore === winsNeeded &&
      loserScore === 0 &&
      match.reason !== 'opponent-disconnected' &&
      match.reason !== 'player-forfeit';

    const profMap = new Map(
      (
        await Promise.all(
          match.players
            .filter((p) => !p.isBot)
            .map(async (p) => [p.userId, await getProfile(p.userId)] as const)
        )
      ).filter((entry): entry is readonly [string, NonNullable<typeof entry[1]>] => Boolean(entry[1]))
    );

    for (const p of match.players) {
      if (p.isBot) continue;
      const prof = profMap.get(p.userId);
      if (!prof) continue;

      const oppParticipant = match.players.find((x) => x.userId !== p.userId);
      const oppProf = oppParticipant && !oppParticipant.isBot ? profMap.get(oppParticipant.userId) : undefined;
      const opponentElo = oppProf?.rating ?? (hasBot ? prof.rating : ELO_CONFIG.startingElo);
      const won = p.userId === winnerId;
      const matchesBefore = prof.rankedWins + prof.rankedLosses;
      const calc = calculateRankedEloOutcome({
        playerElo: prof.rating,
        opponentElo,
        won,
        matchesPlayed: matchesBefore,
        isSweepWin: won && isSweep,
        currentWinStreak: prof.rankedWinStreak,
        isBot: hasBot,
      });

      const matchesAfter = calc.botCutoffZero ? matchesBefore : matchesBefore + 1;
      const placedBefore = isPlaced(matchesBefore);
      const placedAfter = isPlaced(matchesAfter);
      const tierBefore = getTierInfo(prof.rating).tier.name;
      const tierAfter = getTierInfo(calc.afterElo).tier.name;
      const idxBefore = getTierOrderIndex(tierBefore);
      const idxAfter = getTierOrderIndex(tierAfter);

      const promoted = !calc.botCutoffZero && placedAfter && (!placedBefore || idxAfter > idxBefore);
      const demoted = !calc.botCutoffZero && placedBefore && placedAfter && idxAfter < idxBefore;

      // 1500+ Ranked bot fallback is unranked practice: do not mutate Elo, W/L, win streak, or decay timer
      if (!calc.botCutoffZero) {
        await updateRankedRatingAndRecord(
          p.userId,
          calc.afterElo,
          won,
          calc.newWinStreak,
          nowMs
        );
      }
      const bestRoundMs = match.roundHistory
        .map((r) => r.players[p.userId]?.validTimeMs ?? null)
        .filter((t): t is number => t !== null && t > 0)
        .sort((a, b) => a - b)[0] ?? null;
      if (bestRoundMs !== null && !calc.botCutoffZero) {
        await recordProfileModePb({
          userId: p.userId,
          key: '1v1:ranked',
          label: '1v1 Ranked',
          timeMs: bestRoundMs,
          dayKey: match.dayKey,
        });
      }
      await appendProfileRecentMatch(p.userId, {
        id: match.matchId,
        mode: 'ranked',
        ruleName: calc.botCutoffZero ? 'Ranked 1v1 (Unranked vs Bot)' : 'Ranked 1v1',
        result: won ? 'win' : 'loss',
        timeMs: bestRoundMs,
        opponent: oppParticipant?.username ?? 'Opponent',
        eloDelta: calc.delta,
        dayKey: match.dayKey,
        atMs: nowMs,
      });
      if (!calc.botCutoffZero) {
        await syncUserRankedAndCupFlair(p.userId).catch(() => false);
      }

      eloChanges[p.userId] = {
        before: prof.rating,
        after: calc.afterElo,
        delta: calc.delta,
        matchesBefore,
        matchesAfter,
        placedBefore,
        placedAfter,
        tierBefore,
        tierAfter,
        promoted,
        demoted,
        botHalfK: calc.botHalfK,
        botCutoffZero: calc.botCutoffZero,
      };
    }

    match.eloChanges = eloChanges;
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
                if (boardRes.rank === null || boardRes.rank <= 3) {
                  await syncPinnedResultsAfterDailyFinish({ dayKey: match.dayKey });
                }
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
          if (boardRes.rank === null || boardRes.rank <= 3) {
            await syncPinnedResultsAfterDailyFinish({ dayKey: match.dayKey });
          }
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

export async function fetchSyncedMatchState(
  matchId: string,
  viewerUserId?: string | undefined
): Promise<MatchState | null> {
  const out = await mutateMatchAtomic(matchId, (current, nowMs) => {
    if (viewerUserId && !current.playerIds.includes(viewerUserId)) {
      return null;
    }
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
    if (current.status !== 'racing' || current.roundStartAt <= 0 || nowMs < current.roundStartAt) {
      return null;
    }
    // Cap live progress cursor to feasible human pace so /match/progress cannot spoof timeout wins
    const elapsedMs = Math.max(0, nowMs - current.roundStartAt);
    const maxPlausibleIndex = Math.min(current.letterCount, Math.floor(elapsedMs / 40) + 1);
    const clamped = Math.min(maxPlausibleIndex, index);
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
  practiceGuideUsed?: boolean | undefined;
  inputMode?: RaceInputMode | undefined;
}): Promise<{ ok: true; match: MatchState } | { ok: false; error: string }> {
  if (params.practiceGuideUsed) {
    return { ok: false, error: 'Keyboard guide is disabled in 1v1 matches.' };
  }
  const rawMatch = await redis.get(REDIS_KEYS.match(params.matchId));
  if (!rawMatch) {
    return { ok: false, error: 'Match not found.' };
  }
  let peek: MatchState;
  try {
    peek = JSON.parse(rawMatch) as MatchState;
  } catch {
    return { ok: false, error: 'Match data unavailable.' };
  }
  const nowMs = Date.now();

  if (!peek.playerIds.includes(params.userId)) {
    return { ok: false, error: 'You are not a participant in this match.' };
  }
  if (
    (peek.status !== 'racing' && peek.status !== 'countdown') ||
    peek.roundStartAt <= 0 ||
    nowMs < peek.roundStartAt - 300
  ) {
    return { ok: false, error: 'Round has not started yet.' };
  }
  if (params.round !== peek.currentRound) {
    return { ok: false, error: 'Round mismatch.' };
  }

  const allowIncomplete =
    params.timedOut ||
    Boolean(peek.suddenDeath) ||
    nowMs >= peek.roundStartAt + peek.roundLimitMs;
  const isClickOnly = Boolean(peek.clickOnly || peek.mirrored || peek.duelKind === 'mirror-duel');
  const validation = validateKeyLog({
    keyLog: params.keyLog,
    expectedLength: peek.letterCount,
    startedAtMs: peek.roundStartAt,
    serverNowMs: nowMs,
    falseStarted: params.falseStarted,
    allowIncomplete,
    clickOnly: isClickOnly,
    inputMode: params.inputMode,
    maxWallClockLagMs: 12_000,
    maxKeyTimestampMs: peek.roundLimitMs + 2_000,
  });

  if (!validation.valid) {
    return { ok: false, error: `Rejected keyLog: ${validation.reason}` };
  }

  const suddenDeathFailed = Boolean(peek.suddenDeath && validation.mistakesInLog > 0);
  let recordedNewSubmission = false;

  const out = await mutateMatchAtomic(params.matchId, (current, atomicNow) => {
    if (
      current.status === 'finished' ||
      current.status === 'cancelled' ||
      current.status === 'ready-check' ||
      current.roundStartAt <= 0
    ) {
      return { match: current, events: [], applyEndRewards: false };
    }
    if (params.round !== current.currentRound) {
      return { match: current, events: [], applyEndRewards: false };
    }
    if (current.submissions[params.userId]) {
      return { match: current, events: [], applyEndRewards: false };
    }

    recordedNewSubmission = true;
    // Flagged (< 2.6s equivalent) or Sudden Death mistake runs cannot win the round or earn Elo
    const finishedWithinLimit =
      !suddenDeathFailed &&
      !validation.flaggedUnverified &&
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

  if (recordedNewSubmission && validation.flaggedUnverified && validation.timeMs !== null) {
    const player = out.match.players.find((p) => p.userId === params.userId);
    if (player && !player.isBot) {
      await recordFlaggedRun({
        id: createRandomId('flag'),
        userId: player.userId,
        username: player.username,
        dayKey: out.match.dayKey,
        mode: out.match.mode === 'ranked' ? 'ranked' : 'duel-daily',
        timeMs: validation.timeMs,
        equivalent26Ms: validation.equivalent26Ms ?? validation.timeMs,
        letterCount: out.match.letterCount,
        scoreValue: validation.timeMs,
        boardKey:
          out.match.mode === 'ranked'
            ? REDIS_KEYS.rankWorld
            : REDIS_KEYS.lbDuel(out.match.dayKey),
        matchId: out.match.matchId,
        createdAt: nowMs,
        status: 'pending',
      }).catch(() => undefined);
    }
  }

  if (
    recordedNewSubmission &&
    !suddenDeathFailed &&
    validation.completed &&
    validation.timeMs !== null &&
    !validation.flaggedUnverified &&
    out.match.ruleId
  ) {
    const player = out.match.players.find((p) => p.userId === params.userId);
    const offsetsMs = extractOffsetsFromKeyLog(params.keyLog);
    if (player && !player.isBot && offsetsMs.length > 0) {
      void saveUserRulePbGhostIfFaster({
        userId: player.userId,
        username: player.username,
        snoovatarUrl: player.snoovatarUrl,
        ruleId: out.match.ruleId,
        timeMs: validation.timeMs,
        offsetsMs,
        nowMs,
      }).catch(() => undefined);
    }
  }

  return { ok: true, match: sanitizeMatchForClient(out.match) };
}

export async function forfeitActiveMatch(
  matchId: string,
  userId: string
): Promise<MatchState | null> {
  const out = await mutateMatchAtomic(matchId, (current, nowMs) => {
    if (!current.playerIds.includes(userId)) {
      return null;
    }
    const res = resolveForfeitState({
      status: current.status,
      playerIds: current.playerIds,
      leavingUserId: userId,
    });
    if (!res.changed) {
      return { match: current, events: [], applyEndRewards: false };
    }
    if (res.status === 'cancelled') {
      const updated: InternalMatchState = {
        ...current,
        status: 'cancelled',
        reason: res.reason ?? 'player-left-ready',
        updatedAt: nowMs,
      };
      return {
        match: updated,
        events: [{ type: 'match_cancelled', reason: 'Opponent left before ready' }],
        applyEndRewards: true,
      };
    }
    const updated: InternalMatchState = {
      ...current,
      status: 'finished',
      winnerUserId: res.winnerUserId,
      reason: res.reason ?? 'player-forfeit',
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

export async function markMatchPlayerReady(
  matchId: string,
  userId: string
): Promise<{ ok: true; match: MatchState } | { ok: false; error: string }> {
  const out = await mutateMatchAtomic(matchId, (current, nowMs) => {
    if (!current.playerIds.includes(userId)) return null;
    if (current.status === 'finished' || current.status === 'cancelled') {
      return { match: current, events: [], applyEndRewards: false };
    }
    const nextPhase = markPlayerReadyInState({
      state: {
        status: current.status,
        playerIds: current.playerIds,
        readyBy: current.readyBy,
        awayBy: current.awayBy,
        awayDeadlineAt: current.awayDeadlineAt,
        ...(current.botReadyAt ? { botReadyAtByUser: current.botReadyAt } : {}),
        readyDeadlineAt: current.readyDeadlineAt,
        roundStartAt: current.roundStartAt,
      },
      userId,
      nowMs,
    });

    if (nextPhase.status === 'cancelled') {
      const updated: InternalMatchState = {
        ...current,
        status: 'cancelled',
        winnerUserId: null,
        reason: nextPhase.cancelReason ?? 'ready-timeout',
        updatedAt: nowMs,
      };
      return {
        match: updated,
        events: [{ type: 'match_cancelled', reason: "Opponent didn't show up" }],
        applyEndRewards: true,
      };
    }

    const updated: InternalMatchState = {
      ...current,
      status: nextPhase.status,
      readyBy: nextPhase.readyBy,
      awayBy: nextPhase.awayBy,
      awayDeadlineAt: nextPhase.awayDeadlineAt,
      roundStartAt: nextPhase.roundStartAt,
      lastHeartbeatAt: {
        ...current.lastHeartbeatAt,
        [userId]: Math.max(current.lastHeartbeatAt[userId] ?? 0, nowMs),
      },
      updatedAt: nowMs,
    };

    const events: TransitionOutput['events'] = [{ type: 'player_ready', userId }];
    if (
      (current.status === 'ready-check' || current.status === 'round-over') &&
      nextPhase.status === 'countdown'
    ) {
      for (const pid of updated.playerIds) {
        updated.lastHeartbeatAt[pid] = nextPhase.roundStartAt;
        updated.lastProgressAt[pid] = nextPhase.roundStartAt;
      }
      events.push({
        type: 'countdown_start',
        round: updated.currentRound,
        serverStartAt: nextPhase.roundStartAt,
      });
    }

    return {
      match: updated,
      events,
      applyEndRewards: false,
    };
  });

  if (!out) {
    return { ok: false, error: 'Match not found.' };
  }
  return { ok: true, match: sanitizeMatchForClient(out.match) };
}

export async function setMatchPlayerPresence(
  matchId: string,
  userId: string,
  hidden: boolean
): Promise<{ ok: true; match: MatchState } | { ok: false; error: string }> {
  const out = await mutateMatchAtomic(matchId, (current, nowMs) => {
    if (!current.playerIds.includes(userId)) return null;
    if (current.status === 'finished' || current.status === 'cancelled') {
      return { match: current, events: [], applyEndRewards: false };
    }
    const nextPhase = markPlayerPresenceInState({
      state: {
        status: current.status,
        playerIds: current.playerIds,
        readyBy: current.readyBy,
        awayBy: current.awayBy,
        awayDeadlineAt: current.awayDeadlineAt,
        ...(current.botReadyAt ? { botReadyAtByUser: current.botReadyAt } : {}),
        readyDeadlineAt: current.readyDeadlineAt,
        roundStartAt: current.roundStartAt,
      },
      userId,
      hidden,
      botUserIds: current.players.filter((p) => p.isBot).map((p) => p.userId),
      nowMs,
    });
    const updated: InternalMatchState = {
      ...current,
      status: nextPhase.status,
      readyBy: nextPhase.readyBy,
      awayBy: nextPhase.awayBy,
      awayDeadlineAt: nextPhase.awayDeadlineAt,
      readyDeadlineAt: nextPhase.readyDeadlineAt,
      roundStartAt: nextPhase.roundStartAt,
      lastHeartbeatAt: {
        ...current.lastHeartbeatAt,
        [userId]: Math.max(current.lastHeartbeatAt[userId] ?? 0, nowMs),
      },
      updatedAt: nowMs,
    };
    const events: TransitionOutput['events'] = [];
    if (
      (current.status === 'ready-check' || current.status === 'round-over') &&
      nextPhase.status === 'countdown'
    ) {
      for (const pid of updated.playerIds) {
        updated.lastHeartbeatAt[pid] = nextPhase.roundStartAt;
        updated.lastProgressAt[pid] = nextPhase.roundStartAt;
      }
      events.push({
        type: 'countdown_start',
        round: updated.currentRound,
        serverStartAt: nextPhase.roundStartAt,
      });
    }
    return { match: updated, events, applyEndRewards: false };
  });

  if (!out) {
    return { ok: false, error: 'Match not found.' };
  }
  return { ok: true, match: sanitizeMatchForClient(out.match) };
}

export async function relayMatchEmote(
  matchId: string,
  userId: string,
  emote: MatchEmote
): Promise<{ ok: true } | { ok: false; error: string }> {
  const cdKey = REDIS_KEYS.emoteCooldown(matchId, userId);
  const existingCd = await redis.get(cdKey);
  if (existingCd) {
    return { ok: false, error: 'Emote cooldown (2s).' };
  }
  const rawMatch = await redis.get(REDIS_KEYS.match(matchId));
  if (!rawMatch) return { ok: false, error: 'Match not found.' };
  const match = JSON.parse(rawMatch) as MatchState;
  if (!match.playerIds.includes(userId)) {
    return { ok: false, error: 'Not in match.' };
  }

  const nowMs = Date.now();
  await redis.set(cdKey, '1', {
    expiration: new Date(nowMs + LIVE_MATCH_CONFIG.emoteCooldownMs),
  });
  await realtime.send(getMatchRealtimeChannel(matchId), {
    type: 'match_emote',
    matchId,
    userId,
    emote,
    sentAt: nowMs,
  });
  return { ok: true };
}

export async function requestMatchRematch(
  matchId: string,
  userId: string
): Promise<{ ok: true; match: MatchState; rematchMatch?: MatchState | undefined } | { ok: false; error: string }> {
  const out = await mutateMatchAtomic(matchId, (current, nowMs) => {
    if (!current.playerIds.includes(userId)) return null;
    if (current.status !== 'finished') return null;
    if (current.rematchMatchId) {
      return { match: current, events: [], applyEndRewards: false };
    }

    const deadline = current.rematchDeadlineAt ?? current.updatedAt + LIVE_MATCH_CONFIG.rematchWindowMs;
    if (nowMs > deadline) {
      return { match: current, events: [], applyEndRewards: false };
    }
    // Never allow a pre-midnight duel-daily match to rematch into yesterday's finalized board
    if (current.mode === 'duel-daily' && current.dayKey !== getUtcDayKey(nowMs)) {
      return null;
    }

    const votes = { ...(current.rematchVotes ?? {}), [userId]: true };
    const bot = current.players.find((p) => p.isBot);
    if (bot) {
      votes[bot.userId] = true;
    }
    const updated: InternalMatchState = {
      ...current,
      rematchVotes: votes,
      rematchDeadlineAt: deadline,
      updatedAt: nowMs,
    };
    return { match: updated, events: [], applyEndRewards: false };
  });

  if (!out) {
    return { ok: false, error: 'Unable to request rematch.' };
  }

  const match = out.match;
  if (match.rematchMatchId) {
    const existingRaw = await redis.get(REDIS_KEYS.match(match.rematchMatchId));
    const existing = existingRaw ? (JSON.parse(existingRaw) as MatchState) : undefined;
    return {
      ok: true,
      match: sanitizeMatchForClient(match),
      rematchMatch: existing ? sanitizeMatchForClient(existing) : undefined,
    };
  }

  const bothAccepted = match.playerIds.every((pid) => Boolean(match.rematchVotes?.[pid]));
  if (!bothAccepted) {
    await realtime.send(getMatchRealtimeChannel(matchId), {
      type: 'rematch_update',
      matchId,
      match: sanitizeMatchForClient(match),
    });
    return { ok: true, match: sanitizeMatchForClient(match) };
  }

  // Refresh latest player ratings before creating rematch
  const nowMs = Date.now();
  const [p0Prof, p1Prof] = await Promise.all([
    match.players[0].isBot ? Promise.resolve(null) : getProfile(match.players[0].userId),
    match.players[1].isBot ? Promise.resolve(null) : getProfile(match.players[1].userId),
  ]);

  const p0 = {
    ...match.players[0],
    rating: p0Prof?.rating ?? match.players[0].rating,
    recentTimes: p0Prof?.recentTimes ?? match.players[0].recentTimes,
  };
  const p1 = {
    ...match.players[1],
    rating: match.players[1].isBot
      ? p0.rating
      : (p1Prof?.rating ?? match.players[1].rating),
    recentTimes: p1Prof?.recentTimes ?? match.players[1].recentTimes,
  };

  const newMatchId = createRandomId('rm');
  const rematchDayKey = getUtcDayKey(nowMs);
  const newMatch = buildInitialMatchState({
    matchId: newMatchId,
    dayKey: rematchDayKey,
    mode: match.mode,
    queueOrigin: match.queueOrigin,
    unrankedBotFallback:
      match.mode === 'ranked' &&
      p1.isBot &&
      p0.rating >= ELO_CONFIG.botCutoffElo,
    players: [p0, p1],
    sequenceModeOverride: match.sequenceMode,
    seriesFormatOverride: match.seriesFormat === 5 ? 5 : 3,
    nowMs,
  });

  const ttlDate = new Date(nowMs + LIVE_MATCH_CONFIG.matchRedisTtlSec * 1000);
  const linkedOld: InternalMatchState = {
    ...match,
    rematchMatchId: newMatchId,
    updatedAt: nowMs,
  };

  await Promise.all([
    redis.set(REDIS_KEYS.match(newMatchId), JSON.stringify(newMatch), { expiration: ttlDate }),
    redis.set(REDIS_KEYS.match(matchId), JSON.stringify(linkedOld), { expiration: ttlDate }),
    redis.zAdd(REDIS_KEYS.activeMatches, { member: newMatchId, score: nowMs }),
    ...newMatch.players
      .filter((p) => !p.isBot)
      .map((p) => redis.set(REDIS_KEYS.userMatch(p.userId), newMatchId, { expiration: ttlDate })),
  ]);

  await realtime.send(getMatchRealtimeChannel(matchId), {
    type: 'rematch_ready',
    matchId,
    newMatch: sanitizeMatchForClient(newMatch),
  });

  return {
    ok: true,
    match: sanitizeMatchForClient(linkedOld),
    rematchMatch: sanitizeMatchForClient(newMatch),
  };
}
