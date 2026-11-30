import { Hono } from 'hono';
import { context, redis } from '@devvit/web/server';
import {
  getDailyMetadata,
  getUtcDayKey,
  getUtcMonthKey,
  getYesterdayDayKey,
  isValidDayKey,
} from '../../shared/calendar';
import { BOARD_CONFIG, GAME_CONFIG } from '../../shared/config';
import { computePercentileFaster, evaluateSoloAttempt } from '../../shared/scoring';
import { generateSequence, getDailySoloSequence } from '../../shared/sequences';
import { validateKeyLog } from '../../shared/validation';
import type {
  BoardTabId,
  FriendRoomCreateRequest,
  InitPayload,
  KeyLogEntry,
  QueueType,
  RaceStartRequest,
  ShareRequest,
  SoloFinishRequest,
  SoloFinishResponse,
} from '../../shared/types';
import {
  forfeitActiveMatch,
  fetchSyncedMatchState,
  recordMatchHeartbeat,
  relayMatchProgress,
  submitMatchRoundFinish,
} from '../core/matchEngine';
import {
  createFriendRoom,
  getFriendRoomStatus,
  joinFriendRoom,
  joinMatchmakingQueue,
  leaveMatchmakingQueue,
  pollQueueStatus,
} from '../core/matchmaking';
import {
  resolveCurrentRedditPlayer,
  submitDailyShareComment,
  updateFlairAfterDailyCompletion,
} from '../core/redditHelpers';
import {
  REDIS_KEYS,
  appendNormalizedRecentTime,
  applyDailyCompletionStreak,
  consumeRaceToken,
  createRandomId,
  fetchAllBoards,
  fetchBoard,
  getDuelDailyStatus,
  getProfile,
  getSoloStatus,
  issueRaceToken,
  recordFlaggedRun,
  recordSoloDailyBoardEntry,
  updateSprintPbIfFaster,
} from '../core/redisStore';

export const api = new Hono();

function readDayKeyFromPostData(postData: unknown): string | null {
  if (!postData || typeof postData !== 'object') return null;
  if ('dayKey' in postData && typeof postData.dayKey === 'string' && isValidDayKey(postData.dayKey)) {
    return postData.dayKey;
  }
  return null;
}

function buildPostUrl(subredditName: string | undefined, postId: string | null): string | null {
  if (!subredditName || !postId) return null;
  const bareId = postId.replace(/^t3_/, '');
  return `https://www.reddit.com/r/${subredditName}/comments/${bareId}`;
}

api.get('/time', (c) => {
  return c.json({ serverNow: Date.now() }, 200);
});

api.get('/init', async (c) => {
  const nowMs = Date.now();
  const todayKey = getUtcDayKey(nowMs);
  const postId = context.postId ?? null;
  const subredditName = context.subredditName ?? null;

  let postDayKey = readDayKeyFromPostData(context.postData);
  if (!postDayKey && postId) {
    const storedDay = await redis.get(REDIS_KEYS.postDay(postId));
    if (storedDay && isValidDayKey(storedDay)) {
      postDayKey = storedDay;
    }
  }
  const activePostDayKey: string = postDayKey ?? todayKey;

  const resolvedPlayer = await resolveCurrentRedditPlayer();
  const profile = resolvedPlayer ? await getProfile(resolvedPlayer.userId) : null;
  const viewerId = profile?.userId ?? null;

  const isPastDayPost = activePostDayKey !== todayKey;
  const boardMonthKey = getUtcMonthKey(activePostDayKey);

  const [todayPostId, soloStatus, duelStatus, boards] = await Promise.all([
    redis.get(REDIS_KEYS.dailyPost(todayKey)),
    getSoloStatus(viewerId, activePostDayKey),
    getDuelDailyStatus(viewerId, activePostDayKey),
    fetchAllBoards(viewerId, activePostDayKey, boardMonthKey),
  ]);

  const effectiveTodayPostId = todayPostId ?? (!isPastDayPost ? postId : null);

  const payload: InitPayload = {
    loggedIn: Boolean(profile),
    serverNow: nowMs,
    postId,
    postDayKey: activePostDayKey,
    todayKey,
    isPastDayPost,
    todayPostId: effectiveTodayPostId,
    todayPostUrl: buildPostUrl(context.subredditName, effectiveTodayPostId),
    subredditName,
    daily: getDailyMetadata(todayKey),
    postDaily: getDailyMetadata(activePostDayKey),
    profile,
    soloStatus,
    duelStatus,
    boards,
  };

  return c.json(payload, 200);
});

api.get('/boards', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  const viewerId = player?.userId ?? null;
  const rawDayKey = c.req.query('dayKey');
  const dayKey = rawDayKey && isValidDayKey(rawDayKey) ? rawDayKey : getUtcDayKey();
  const monthKey = getUtcMonthKey(dayKey);
  const tab = c.req.query('tab');

  const validTabs: BoardTabId[] = [
    'today-solo',
    'today-1v1',
    'wins-today',
    'wins-month',
    'ranked',
    'sprint',
  ];

  if (tab && validTabs.includes(tab as BoardTabId)) {
    const board = await fetchBoard(tab as BoardTabId, viewerId, dayKey, monthKey);
    return c.json(board, 200);
  }

  const all = await fetchAllBoards(viewerId, dayKey, monthKey);
  return c.json(all, 200);
});

api.post('/race/start', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in to Reddit to start an official race.' }, 401);
  }

  const body = await c.req.json<RaceStartRequest>();
  const mode = body.mode === 'sprint' ? 'sprint' : 'solo-daily';
  const dayKey = getUtcDayKey();
  const daily = getDailyMetadata(dayKey);

  let sequence: string[];
  let limitMs: number | null = null;
  let runs = 1;
  let isPractice = false;
  let challengeName = 'Solo Sprint';

  if (mode === 'solo-daily') {
    const soloDone = await redis.get(REDIS_KEYS.soloDone(dayKey, player.userId));
    isPractice = Boolean(soloDone);
    sequence = getDailySoloSequence(dayKey, daily.solo.kind);
    limitMs = daily.solo.limitMs;
    runs = daily.solo.runs;
    challengeName = daily.solo.name;
  } else {
    sequence = generateSequence('classic', { runs: 1 });
  }

  const issued = await issueRaceToken({
    userId: player.userId,
    mode,
    dayKey,
    sequence,
    limitMs,
    runs,
    isPractice,
    challengeName,
  });

  if (!issued.allowed || !issued.token) {
    return c.json(
      { error: 'Rate limit reached (max 30 race starts per 10 minutes). Take a short breather!' },
      429
    );
  }

  return c.json(
    {
      raceId: issued.token.raceId,
      mode: issued.token.mode,
      dayKey: issued.token.dayKey,
      sequence: issued.token.sequence,
      serverStartAt: issued.token.serverStartAt,
      limitMs: issued.token.limitMs,
      runs: issued.token.runs,
      isPractice: issued.token.isPractice,
      challengeName: issued.token.challengeName,
    },
    200
  );
});

api.post('/solo/finish', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }

  const body = await c.req.json<SoloFinishRequest>();
  if (!body.raceId || typeof body.raceId !== 'string') {
    return c.json({ error: 'Missing raceId.' }, 400);
  }

  const token = await consumeRaceToken(body.raceId, player.userId);
  if (!token) {
    return c.json({ error: 'Invalid, expired, or already-used raceId.' }, 409);
  }

  const nowMs = Date.now();
  const keyLog: KeyLogEntry[] = Array.isArray(body.keyLog) ? body.keyLog : [];
  const allowIncomplete = Boolean(body.timedOut);

  const validation = validateKeyLog({
    keyLog,
    expectedLength: token.sequence.length,
    startedAtMs: token.serverStartAt,
    serverNowMs: nowMs,
    falseStarted: Boolean(body.falseStarted),
    allowIncomplete,
  });

  if (!validation.valid) {
    return c.json({ error: `Validation rejected: ${validation.reason}`, reason: validation.reason }, 400);
  }

  const evalRes = evaluateSoloAttempt({
    completedSequence: validation.completed,
    validTimeMs: validation.timeMs,
    limitMs: token.limitMs,
  });

  if (validation.completed && validation.timeMs !== null && !validation.flaggedUnverified) {
    await appendNormalizedRecentTime(player.userId, validation.timeMs, token.sequence.length);
  }

  let isOfficialFirstFinish = false;
  let isPractice = token.isPractice;
  let isNewPb = false;
  let rank: number | null = null;
  let totalPlayers = await redis.zCard(
    token.mode === 'solo-daily' ? REDIS_KEYS.lbSolo(token.dayKey) : REDIS_KEYS.lbSprint
  );
  let percentileFaster: number | null = null;

  if (token.mode === 'solo-daily') {
    if (evalRes.passed && validation.timeMs !== null) {
      const existingDone = await redis.get(REDIS_KEYS.soloDone(token.dayKey, player.userId));
      if (!existingDone) {
        isOfficialFirstFinish = true;
        isPractice = false;

        const boardRes = await recordSoloDailyBoardEntry({
          userId: player.userId,
          dayKey: token.dayKey,
          timeMs: validation.timeMs,
          unverified: validation.flaggedUnverified,
          nowMs,
        });
        rank = boardRes.rank;
        totalPlayers = boardRes.totalPlayers;
        percentileFaster =
          rank !== null ? computePercentileFaster(rank, totalPlayers) : null;

        const yesterdayKey = getYesterdayDayKey(token.dayKey);
        const streakRes = await applyDailyCompletionStreak(
          player.userId,
          token.dayKey,
          yesterdayKey
        );

        if (validation.flaggedUnverified && validation.equivalent26Ms !== null) {
          await recordFlaggedRun({
            id: createRandomId('flag'),
            userId: player.userId,
            username: player.username,
            mode: 'solo-daily',
            dayKey: token.dayKey,
            timeMs: validation.timeMs,
            equivalent26Ms: validation.equivalent26Ms,
            letterCount: token.sequence.length,
            scoreValue: validation.timeMs,
            boardKey: REDIS_KEYS.lbSolo(token.dayKey),
            lockKey: REDIS_KEYS.soloDone(token.dayKey, player.userId),
            createdAt: nowMs,
            status: 'pending',
          });
        } else {
          await updateFlairAfterDailyCompletion({
            userId: player.userId,
            username: player.username,
            dayKey: token.dayKey,
            streak: streakRes.streak,
          });
        }
      } else {
        isPractice = true;
        const [ascRank, total] = await Promise.all([
          redis.zRank(REDIS_KEYS.lbSolo(token.dayKey), player.userId),
          redis.zCard(REDIS_KEYS.lbSolo(token.dayKey)),
        ]);
        rank = ascRank !== undefined ? ascRank + 1 : null;
        totalPlayers = total;
        percentileFaster =
          rank !== null ? computePercentileFaster(rank, totalPlayers) : null;
      }
    } else {
      const existingDone = await redis.get(REDIS_KEYS.soloDone(token.dayKey, player.userId));
      if (existingDone) {
        isPractice = true;
        const [ascRank, total] = await Promise.all([
          redis.zRank(REDIS_KEYS.lbSolo(token.dayKey), player.userId),
          redis.zCard(REDIS_KEYS.lbSolo(token.dayKey)),
        ]);
        rank = ascRank !== undefined ? ascRank + 1 : null;
        totalPlayers = total;
        percentileFaster =
          rank !== null ? computePercentileFaster(rank, totalPlayers) : null;
      }
    }
  } else {
    // Sprint mode
    if (validation.completed && validation.timeMs !== null) {
      const pbRes = await updateSprintPbIfFaster(
        player.userId,
        validation.timeMs,
        validation.flaggedUnverified,
        nowMs
      );
      isNewPb = pbRes.isNewPb;

      if (validation.flaggedUnverified && validation.equivalent26Ms !== null) {
        await recordFlaggedRun({
          id: createRandomId('flag'),
          userId: player.userId,
          username: player.username,
          mode: 'sprint',
          dayKey: token.dayKey,
          timeMs: validation.timeMs,
          equivalent26Ms: validation.equivalent26Ms,
          letterCount: token.sequence.length,
          scoreValue: validation.timeMs,
          boardKey: REDIS_KEYS.lbSprint,
          createdAt: nowMs,
          status: 'pending',
        });
      }

      const [ascRank, total] = await Promise.all([
        redis.zRank(REDIS_KEYS.lbSprint, player.userId),
        redis.zCard(REDIS_KEYS.lbSprint),
      ]);
      rank = ascRank !== undefined ? ascRank + 1 : null;
      totalPlayers = total;
      percentileFaster =
        rank !== null ? computePercentileFaster(rank, totalPlayers) : null;
    }
  }

  const [updatedProfile, shareLocked] = await Promise.all([
    getProfile(player.userId),
    token.mode === 'solo-daily'
      ? redis.get(REDIS_KEYS.shareLock(token.dayKey, 'solo-daily', player.userId))
      : Promise.resolve(undefined),
  ]);

  const finalProfile = updatedProfile ?? {
    userId: player.userId,
    username: player.username,
    snoovatarUrl: player.snoovatarUrl,
    rating: GAME_CONFIG.defaultElo,
    rankedWins: 0,
    rankedLosses: 0,
    sprintPbMs: null,
    recentTimes: [],
    streak: 0,
    bestStreak: 0,
    lastStreakDay: null,
    createdAt: nowMs,
  };

  const response: SoloFinishResponse = {
    accepted: true,
    unverified: validation.flaggedUnverified,
    timeMs: validation.timeMs,
    completed: evalRes.completed,
    passed: token.mode === 'sprint' ? validation.completed : evalRes.passed,
    limitMs: token.limitMs,
    reachedIndex: validation.reachedIndex,
    totalLetters: token.sequence.length,
    accuracyPct: validation.accuracyPct,
    isOfficialFirstFinish,
    isPractice,
    isNewPb,
    rank,
    totalPlayers,
    percentileFaster,
    streak: finalProfile.streak,
    bestStreak: finalProfile.bestStreak,
    canShare:
      token.mode === 'solo-daily' &&
      !validation.flaggedUnverified &&
      !shareLocked &&
      Boolean(await redis.get(REDIS_KEYS.soloDone(token.dayKey, player.userId))),
    sharedToday: Boolean(shareLocked),
    profile: finalProfile,
  };

  return c.json(response, 200);
});

api.post('/queue/join', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in to Reddit to join 1v1 matchmaking.' }, 401);
  }

  const profile = await getProfile(player.userId);
  const body = await c.req.json<{ queue?: QueueType }>();
  const queue: QueueType = body.queue === 'duel-daily' ? 'duel-daily' : 'ranked';

  const status = await joinMatchmakingQueue(
    {
      userId: player.userId,
      username: player.username,
      snoovatarUrl: player.snoovatarUrl,
      rating: profile?.rating ?? GAME_CONFIG.defaultElo,
      isBot: false,
      recentTimes: profile?.recentTimes ?? [],
    },
    queue
  );

  return c.json(status, 200);
});

api.get('/queue/status', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const status = await pollQueueStatus(player.userId);
  return c.json(status, 200);
});

api.post('/queue/leave', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  await leaveMatchmakingQueue(player.userId);
  return c.json({ ok: true }, 200);
});

api.post('/room/create', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in to Reddit to host a Friend Duel.' }, 401);
  }

  const profile = await getProfile(player.userId);
  const body = await c.req.json<FriendRoomCreateRequest>();
  const sequenceMode =
    body.sequenceMode === 'reverse' || body.sequenceMode === 'shuffled'
      ? body.sequenceMode
      : 'classic';
  const seriesFormat = body.seriesFormat === 5 ? 5 : 3;

  const room = await createFriendRoom(
    {
      userId: player.userId,
      username: player.username,
      snoovatarUrl: player.snoovatarUrl,
      rating: profile?.rating ?? GAME_CONFIG.defaultElo,
      isBot: false,
      recentTimes: profile?.recentTimes ?? [],
    },
    sequenceMode,
    seriesFormat
  );

  return c.json(room, 200);
});

api.get('/room/status', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const code = c.req.query('code') ?? '';
  const status = await getFriendRoomStatus(code);
  return c.json(status, 200);
});

api.post('/room/join', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in to Reddit to join a Friend Duel.' }, 401);
  }

  const profile = await getProfile(player.userId);
  const body = await c.req.json<{ code?: string }>();
  const res = await joinFriendRoom(
    {
      userId: player.userId,
      username: player.username,
      snoovatarUrl: player.snoovatarUrl,
      rating: profile?.rating ?? GAME_CONFIG.defaultElo,
      isBot: false,
      recentTimes: profile?.recentTimes ?? [],
    },
    body.code ?? ''
  );

  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json({ match: res.match }, 200);
});

api.get('/match/state', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const matchId = c.req.query('matchId');
  if (!matchId) {
    return c.json({ error: 'Missing matchId.' }, 400);
  }
  const match = await fetchSyncedMatchState(matchId);
  if (!match) {
    return c.json({ error: 'Match not found.' }, 404);
  }
  return c.json({ match, serverNow: Date.now() }, 200);
});

api.post('/match/progress', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const body = await c.req.json<{ matchId?: string; index?: number }>();
  if (!body.matchId || typeof body.index !== 'number') {
    return c.json({ error: 'Invalid progress payload.' }, 400);
  }
  const ok = await relayMatchProgress(body.matchId, player.userId, body.index);
  return c.json({ ok }, ok ? 200 : 404);
});

api.post('/match/heartbeat', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const body = await c.req.json<{ matchId?: string }>();
  if (!body.matchId) {
    return c.json({ error: 'Missing matchId.' }, 400);
  }
  const match = await recordMatchHeartbeat(body.matchId, player.userId);
  if (!match) {
    return c.json({ error: 'Match not found.' }, 404);
  }
  return c.json({ match, serverNow: Date.now() }, 200);
});

api.post('/match/finish', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const body = await c.req.json<{
    matchId?: string;
    round?: number;
    keyLog?: KeyLogEntry[];
    falseStarted?: boolean;
    timedOut?: boolean;
  }>();

  if (!body.matchId || typeof body.round !== 'number' || !Array.isArray(body.keyLog)) {
    return c.json({ error: 'Invalid match finish payload.' }, 400);
  }

  const res = await submitMatchRoundFinish({
    matchId: body.matchId,
    userId: player.userId,
    round: body.round,
    keyLog: body.keyLog,
    falseStarted: Boolean(body.falseStarted),
    timedOut: Boolean(body.timedOut),
  });

  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json({ match: res.match, serverNow: Date.now() }, 200);
});

api.post('/match/forfeit', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const body = await c.req.json<{ matchId?: string }>();
  if (!body.matchId) {
    return c.json({ error: 'Missing matchId.' }, 400);
  }
  const match = await forfeitActiveMatch(body.matchId, player.userId);
  if (!match) {
    return c.json({ error: 'Match not found.' }, 404);
  }
  return c.json({ match }, 200);
});

api.post('/share', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required to share.' }, 401);
  }

  const body = await c.req.json<ShareRequest>();
  const dayKey = isValidDayKey(body.dayKey) ? body.dayKey : getUtcDayKey();
  const kind = body.challengeKind === 'duel-daily' ? 'duel-daily' : 'solo-daily';

  const lockKey = REDIS_KEYS.shareLock(dayKey, kind, player.userId);
  const existingShare = await redis.get(lockKey);
  if (existingShare) {
    return c.json(
      {
        ok: false,
        alreadyShared: true,
        postedAs: 'USER',
        commentText: '',
        error: 'You already shared this daily result today.',
      },
      200
    );
  }

  const [postIdFromDay, profile] = await Promise.all([
    redis.get(REDIS_KEYS.dailyPost(dayKey)),
    getProfile(player.userId),
  ]);

  const targetPostId = postIdFromDay ?? context.postId;
  if (!targetPostId) {
    return c.json({ error: 'Daily post not found for sharing.' }, 404);
  }

  const daily = getDailyMetadata(dayKey);
  let officialTimeMs: number;
  let rank: number | null;
  let challengeLabel: string;

  if (kind === 'solo-daily') {
    const status = await getSoloStatus(player.userId, dayKey);
    if (!status.completed || status.officialTimeMs === null) {
      return c.json({ error: 'Complete today’s Solo Daily before sharing.' }, 400);
    }
    officialTimeMs = status.officialTimeMs;
    rank = status.rank;
    challengeLabel = daily.solo.name;
  } else {
    const status = await getDuelDailyStatus(player.userId, dayKey);
    if (!status.completed || status.officialTimeMs === null) {
      return c.json({ error: 'Complete today’s 1v1 Daily before sharing.' }, 400);
    }
    officialTimeMs = status.officialTimeMs;
    rank = status.rank;
    challengeLabel = `${daily.duel.name} 1v1`;
  }

  const result = await submitDailyShareComment({
    postId: targetPostId,
    username: player.username,
    challengeName: challengeLabel,
    timeMs: officialTimeMs,
    rank,
    streak: profile?.streak ?? 0,
    allowRunAsUser: Boolean(body.allowRunAsUser),
  });

  await redis.set(lockKey, '1', {
    expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
  });

  return c.json(
    {
      ok: true,
      alreadyShared: false,
      postedAs: result.postedAs,
      commentText: result.commentText,
    },
    200
  );
});
