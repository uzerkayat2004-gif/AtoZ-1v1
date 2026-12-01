import { Hono } from 'hono';
import { realtime, redis } from '@devvit/web/server';
import { getUtcDayKey, getYesterdayDayKey, isValidDayKey } from '../../shared/calendar';
import { ELO_CONFIG, getUserRealtimeChannel } from '../../shared/config';
import {
  buildCustomChallengeView,
  CUSTOM_CHALLENGE_DURATION_OPTIONS,
  CUSTOM_CHALLENGE_LIMIT_OPTIONS,
  evaluateCustomChallengeKeyLog,
  getCustomChallengeRule,
} from '../../shared/customChallenge';
import { ALPHABET } from '../../shared/sequences';
import {
  GREMLIN_LINES,
  TROLL_LIMIT_MS,
  buildGremlinGhost,
  getDailyTrollPranks,
  getTrollWeekdayDifficulty,
  isTrollKeyboardDay,
  validateTrollKeyLog,
} from '../../shared/troll';
import { formatMs } from '../../shared/typingEngine';
import { validateKeyLog } from '../../shared/validation';
import type {
  CustomChallengeDurationHours,
  CustomChallengeLimit,
  CustomChallengeRuleId,
  KeyLogEntry,
  PlayerProfile,
  SequenceMode,
  TrollFinishRequest,
  TrollFinishResponse,
  TrollStartResponse,
} from '../../shared/types';
import {
  consumeCustomChallengeRaceToken,
  createCustomChallenge,
  decideCustomChallengeParticipant,
  getCustomChallenge,
  getCustomChallengeView,
  getRemainingCustomChallengeQuota,
  issueCustomChallengeRaceToken,
  joinOrRequestCustomChallenge,
  recordCustomChallengerFinish,
  recordHostCustomFinish,
  saveCustomChallenge,
} from '../core/customChallengeStore';
import {
  createFriendRoom,
  getOrBuildFriendOfflineGhost,
  saveFriendRoomGhost,
} from '../core/matchmaking';
import { getOrAssignPostNumber } from '../core/post';
import {
  resolveCurrentRedditPlayer,
  submitUserOnlyCustomChallengePost,
} from '../core/redditHelpers';
import {
  REDIS_KEYS,
  appendProfileRecentMatch,
  consumeTrollRaceToken,
  getOrCreateProfile,
  getProfile,
  getTrollGremlinTargetForDay,
  issueTrollRaceToken,
  markPlayerRacedToday,
  markVoiceExplainerSeen,
  markVoiceWelcomeSeen,
  recordProfileModePb,
  recordTrollDailyFinish,
} from '../core/redisStore';
import type { ExplainerChallengeKind } from '../../shared/voices';

export const v14Routes = new Hono();

function buildFallbackProfile(
  player: { userId: string; username: string; snoovatarUrl: string | null },
  nowMs: number
): PlayerProfile {
  return {
    userId: player.userId,
    username: player.username,
    snoovatarUrl: player.snoovatarUrl,
    countryCode: 'US',
    countryUpdatedAt: 0,
    countryChosen: false,
    rating: ELO_CONFIG.startingElo,
    rankedWins: 0,
    rankedLosses: 0,
    rankedWinStreak: 0,
    lastRankedAt: 0,
    sprintPbMs: null,
    pbOffsetsMs: null,
    recentTimes: [],
    streak: 0,
    bestStreak: 0,
    lastStreakDay: null,
    letterStats: {},
    createdAt: nowMs,
  };
}

// ---------- Friend Room Ghost Fallback ----------

v14Routes.post('/room/ghost', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required.' }, 401);

  const body = await c.req.json<{
    code?: string;
    timeMs?: number;
    keyLog?: KeyLogEntry[];
    letterCount?: number;
  }>();
  const code = body.code?.trim().toUpperCase();
  if (!code || !Array.isArray(body.keyLog) || typeof body.timeMs !== 'number') {
    return c.json({ error: 'Invalid friend ghost payload.' }, 400);
  }

  const res = await saveFriendRoomGhost({
    code,
    userId: player.userId,
    username: player.username,
    snoovatarUrl: player.snoovatarUrl,
    timeMs: Math.max(1500, body.timeMs),
    keyLog: body.keyLog,
    letterCount: body.letterCount,
  });

  if (!res.ok) return c.json({ error: res.error }, 404);
  return c.json(res, 200);
});

v14Routes.post('/room/ghost-match', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required.' }, 401);

  const body = await c.req.json<{
    code?: string;
    opponentUserId?: string;
    opponentUsername?: string;
    opponentSnoovatarUrl?: string | null;
    sequenceMode?: SequenceMode;
  }>();

  const seqMode: SequenceMode =
    body.sequenceMode === 'reverse' || body.sequenceMode === 'shuffled'
      ? body.sequenceMode
      : 'classic';

  const result = await getOrBuildFriendOfflineGhost({
    code: body.code,
    opponentUserId: body.opponentUserId,
    opponentUsername: body.opponentUsername,
    opponentSnoovatarUrl: body.opponentSnoovatarUrl,
    viewerUserId: player.userId,
    sequenceMode: seqMode,
  });

  return c.json(result, 200);
});

// ---------- Daily Troll ("The Gremlin") ----------

v14Routes.post('/troll/start', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in to Reddit to play Daily Troll.' }, 401);
  }

  let requestedDayKey: string | undefined;
  try {
    const body = await c.req.json<{ dayKey?: string }>();
    requestedDayKey = body.dayKey;
  } catch {
    requestedDayKey = undefined;
  }

  const dayKey =
    requestedDayKey && isValidDayKey(requestedDayKey) ? requestedDayKey : getUtcDayKey();
  const postNumber = await getOrAssignPostNumber(dayKey, false);
  const pranks = getDailyTrollPranks(dayKey);
  const isKeyboardDay = isTrollKeyboardDay(dayKey);
  const gremlinTargetMs = await getTrollGremlinTargetForDay(dayKey);
  const gremlinGhost = buildGremlinGhost({
    dayKey,
    targetMs: gremlinTargetMs,
    letterCount: ALPHABET.length,
  });
  const existingDone = await redis.get(REDIS_KEYS.trollDone(dayKey, player.userId));
  const nowMs = Date.now();

  const token = await issueTrollRaceToken({
    userId: player.userId,
    dayKey,
    sequence: [...ALPHABET],
    pranks,
    isKeyboardDay,
    gremlinTargetMs,
    limitMs: TROLL_LIMIT_MS,
    issuedAtMs: nowMs,
    isPractice: Boolean(existingDone),
  });

  const payload: TrollStartResponse = {
    raceId: token.raceId,
    dayKey,
    postNumber,
    sequence: token.sequence,
    isKeyboardDay,
    difficultyLabel: getTrollWeekdayDifficulty(dayKey).label,
    limitMs: TROLL_LIMIT_MS,
    gremlinTargetMs,
    gremlinGhost,
    pranks,
    isPractice: token.isPractice,
  };

  return c.json(payload, 200);
});

v14Routes.post('/troll/finish', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }

  const body = await c.req.json<TrollFinishRequest>();
  if (!body.raceId || typeof body.raceId !== 'string') {
    return c.json({ error: 'Missing raceId.' }, 400);
  }

  const token = await consumeTrollRaceToken(body.raceId, player.userId);
  if (!token) {
    return c.json({ error: 'Invalid, expired, or already-used raceId.' }, 409);
  }

  const nowMs = Date.now();
  const keyLog: KeyLogEntry[] = Array.isArray(body.keyLog) ? body.keyLog : [];
  const validation = validateTrollKeyLog({
    pranks: token.pranks,
    keyLog,
    startedAtMs: token.issuedAtMs,
    serverNowMs: nowMs,
    fakeGoPenaltyMs: body.fakeGoPenaltyMs,
    allowIncomplete: Boolean(body.timedOut),
  });

  if (!validation.valid) {
    return c.json(
      { error: `Validation rejected: ${validation.reason}`, reason: validation.reason },
      400
    );
  }

  const completed = validation.completed;
  const totalTimeMs = validation.totalTimeMs;
  const passed = Boolean(completed && totalTimeMs !== null && totalTimeMs <= token.limitMs);
  const beatGremlin = Boolean(passed && totalTimeMs !== null && totalTimeMs <= token.gremlinTargetMs);

  await markPlayerRacedToday(token.dayKey, player.userId);

  const rec = await recordTrollDailyFinish({
    userId: player.userId,
    dayKey: token.dayKey,
    yesterdayKey: getYesterdayDayKey(token.dayKey),
    timeMs: totalTimeMs,
    passed,
    beatGremlin,
    nowMs,
  });

  if (passed && totalTimeMs !== null) {
    await recordProfileModePb({
      userId: player.userId,
      key: 'troll:gremlin',
      label: 'Troll · The Gremlin',
      timeMs: totalTimeMs,
      dayKey: token.dayKey,
    });
  }
  await appendProfileRecentMatch(player.userId, {
    id: token.raceId,
    mode: 'troll',
    ruleName: 'The Gremlin',
    result: beatGremlin ? 'win' : 'loss',
    timeMs: totalTimeMs,
    opponent: 'TheGremlin',
    dayKey: token.dayKey,
    atMs: nowMs,
  });

  const updatedProfile = (await getProfile(player.userId, nowMs)) ?? buildFallbackProfile(player, nowMs);
  const detourPrank = token.pranks.find((p) => p.kind === 'detour');
  const totalLetters = token.sequence.length + (detourPrank ? 1 : 0);

  const pranksSurvived = token.pranks
    .filter((p) => p.triggerIndex < validation.reachedIndex || completed)
    .map((p) => p.label);

  const response: TrollFinishResponse = {
    accepted: true,
    timeMs: totalTimeMs,
    rawTypingMs: validation.rawTypingMs,
    penaltyMs: validation.penaltyMs,
    completed,
    passed,
    beatGremlin,
    badgeNewlyUnlocked: rec.badgeNewlyUnlocked,
    gremlinTargetMs: token.gremlinTargetMs,
    limitMs: token.limitMs,
    reachedIndex: validation.reachedIndex,
    totalLetters,
    accuracyPct: validation.accuracyPct,
    isOfficialFirstFinish: rec.isOfficialFirstFinish,
    isPractice: token.isPractice && !rec.isOfficialFirstFinish,
    rank: rec.rank,
    totalPlayers: rec.totalPlayers,
    trollStreak: rec.trollStreak,
    bestTrollStreak: rec.bestTrollStreak,
    beatenByCount: rec.beatenByCount,
    gremlinLine: beatGremlin ? GREMLIN_LINES.win : GREMLIN_LINES.lose,
    pranksSurvived,
    profile: updatedProfile,
  };

  return c.json(response, 200);
});

// ---------- Custom Challenges ("Challenge anyone") ----------

v14Routes.get('/custom/quota', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ remainingDailyQuota: 0 }, 200);
  const remaining = await getRemainingCustomChallengeQuota(player.userId, getUtcDayKey());
  return c.json({ remainingDailyQuota: remaining }, 200);
});

v14Routes.get('/custom/get', async (c) => {
  const id = c.req.query('id');
  if (!id) return c.json({ error: 'Missing challenge id.' }, 400);
  const player = await resolveCurrentRedditPlayer();
  const view = await getCustomChallengeView({
    id,
    viewerUserId: player?.userId ?? null,
    dayKey: getUtcDayKey(),
  });
  if (!view) return c.json({ error: 'Custom challenge not found.' }, 404);
  return c.json({ view }, 200);
});

v14Routes.post('/custom/create', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required to create a challenge.' }, 401);

  const body = await c.req.json<{
    ruleId?: CustomChallengeRuleId;
    playerLimit?: CustomChallengeLimit;
    durationHours?: CustomChallengeDurationHours;
    approveJoiners?: boolean;
  }>();

  const rule = getCustomChallengeRule(body.ruleId ?? 'classic');
  const limit: CustomChallengeLimit = CUSTOM_CHALLENGE_LIMIT_OPTIONS.includes(
    body.playerLimit ?? null
  )
    ? (body.playerLimit ?? null)
    : null;
  const durationHours: CustomChallengeDurationHours = CUSTOM_CHALLENGE_DURATION_OPTIONS.includes(
    body.durationHours ?? 24
  )
    ? (body.durationHours ?? 24)
    : 24;
  const approveJoiners = Boolean(body.approveJoiners);

  const prof = await getOrCreateProfile({
    userId: player.userId,
    username: player.username,
    snoovatarUrl: player.snoovatarUrl,
  });

  const dayKey = getUtcDayKey();
  const created = await createCustomChallenge({
    host: prof,
    dayKey,
    ruleId: rule.id,
    playerLimit: limit,
    durationHours,
    approveJoiners,
  });

  if (!created.ok) {
    return c.json({ error: created.error }, 429);
  }

  const view = buildCustomChallengeView({
    challenge: created.challenge,
    viewerUserId: player.userId,
    remainingDailyQuota: created.remainingDailyQuota,
  });
  return c.json({ view, challengeId: created.challenge.id }, 200);
});

v14Routes.post('/custom/start', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required.' }, 401);

  const body = await c.req.json<{ challengeId?: string; isHostSetup?: boolean }>();
  if (!body.challengeId) return c.json({ error: 'Missing challengeId.' }, 400);

  const challenge = await getCustomChallenge(body.challengeId);
  if (!challenge) return c.json({ error: 'Challenge not found.' }, 404);

  const nowMs = Date.now();
  const isHostSetup = Boolean(body.isHostSetup && challenge.hostUserId === player.userId);
  if (!isHostSetup) {
    if (challenge.status === 'awaiting-host') {
      return c.json({ error: 'Host must finish first to set the target time.' }, 400);
    }
    if (nowMs >= challenge.expiresAt || challenge.status === 'closed') {
      return c.json({ error: 'This challenge is closed or expired.' }, 400);
    }
    const p = challenge.participants[player.userId];
    if (!p || p.status !== 'approved') {
      return c.json({ error: 'Join or wait for host approval before racing.' }, 403);
    }
  }

  const token = await issueCustomChallengeRaceToken({
    challenge,
    userId: player.userId,
    isHostSetup,
    nowMs,
  });

  return c.json(
    {
      raceId: token.raceId,
      challengeId: challenge.id,
      isHostSetup,
      ruleId: challenge.ruleId,
      ruleLabel: challenge.ruleLabel,
      ruleDescription: challenge.ruleDescription,
      sequence: challenge.sequence,
      limitMs: challenge.limitMs,
      clickOnly: challenge.clickOnly,
      suddenDeath: challenge.suddenDeath,
      blackoutImmediate: challenge.blackoutImmediate,
      mirrored: challenge.mirrored,
      hostUsername: challenge.hostUsername,
      hostGhost: challenge.hostGhost,
    },
    200
  );
});

v14Routes.post('/custom/finish', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required.' }, 401);

  const body = await c.req.json<{
    raceId?: string;
    keyLog?: KeyLogEntry[];
    mistakes?: number;
    falseStarted?: boolean;
    timedOut?: boolean;
  }>();

  if (!body.raceId) return c.json({ error: 'Missing raceId.' }, 400);
  const token = await consumeCustomChallengeRaceToken(body.raceId, player.userId);
  if (!token) return c.json({ error: 'Invalid or used custom challenge raceId.' }, 409);

  const challenge = await getCustomChallenge(token.challengeId);
  if (!challenge) return c.json({ error: 'Challenge not found.' }, 404);

  const nowMs = Date.now();
  const rule = getCustomChallengeRule(token.ruleId);
  const keyLog = Array.isArray(body.keyLog) ? body.keyLog : [];
  const sdEval = evaluateCustomChallengeKeyLog({
    rule,
    sequence: token.sequence,
    keyLog,
  });

  const allowIncomplete = Boolean(body.timedOut || sdEval.suddenDeathDied);
  const validation = validateKeyLog({
    keyLog,
    expectedLength: token.sequence.length,
    startedAtMs: token.issuedAtMs,
    serverNowMs: nowMs,
    falseStarted: Boolean(body.falseStarted),
    allowIncomplete,
  });
  if (!validation.valid) {
    return c.json({ error: `Validation rejected: ${validation.reason}` }, 400);
  }

  const completed = !sdEval.suddenDeathDied && validation.completed;
  const timeMs = completed ? validation.timeMs : null;
  const passed = Boolean(
    completed && timeMs !== null && timeMs <= token.limitMs && !validation.flaggedUnverified
  );

  const prof = await getOrCreateProfile({
    userId: player.userId,
    username: player.username,
    snoovatarUrl: player.snoovatarUrl,
  });

  if (token.isHostSetup) {
    if (passed && timeMs !== null) {
      await recordHostCustomFinish({
        challengeId: challenge.id,
        hostProfile: prof,
        timeMs,
        accuracyPct: validation.accuracyPct,
        keyLog,
        nowMs,
      });
    }
  } else {
    await recordCustomChallengerFinish({
      challengeId: challenge.id,
      user: prof,
      timeMs: passed ? timeMs : null,
      completed: passed,
      accuracyPct: validation.accuracyPct,
      keyLog,
      nowMs,
    });
  }

  const view = await getCustomChallengeView({
    id: challenge.id,
    viewerUserId: player.userId,
    dayKey: getUtcDayKey(nowMs),
    nowMs,
  });

  const beatHost = Boolean(
    !token.isHostSetup &&
      passed &&
      timeMs !== null &&
      challenge.hostTimeMs !== null &&
      timeMs < challenge.hostTimeMs
  );

  return c.json(
    {
      accepted: true,
      isHostSetup: token.isHostSetup,
      timeMs,
      completed,
      passed,
      beatHost,
      deadAtLetter: sdEval.deadAtLetter,
      reachedIndex: sdEval.suddenDeathDied ? sdEval.reachedIndex : validation.reachedIndex,
      totalLetters: token.sequence.length,
      accuracyPct: validation.accuracyPct,
      view,
    },
    200
  );
});

v14Routes.post('/custom/publish-post', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required.' }, 401);

  const body = await c.req.json<{ challengeId?: string; allowRunAsUser?: boolean }>();
  if (!body.challengeId) return c.json({ error: 'Missing challengeId.' }, 400);

  const challenge = await getCustomChallenge(body.challengeId);
  if (!challenge) return c.json({ error: 'Challenge not found.' }, 404);
  if (challenge.hostUserId !== player.userId) {
    return c.json({ error: 'Only the creator can publish this challenge post.' }, 403);
  }
  if (challenge.hostTimeMs === null) {
    return c.json({ error: 'Finish your first run to set a target time first.' }, 400);
  }

  if (challenge.postId && challenge.postUrl) {
    const existingView = await getCustomChallengeView({
      id: challenge.id,
      viewerUserId: player.userId,
      dayKey: getUtcDayKey(),
    });
    return c.json(
      {
        postedAs: 'USER' as const,
        postId: challenge.postId,
        postUrl: challenge.postUrl,
        view: existingView,
      },
      200
    );
  }

  const published = await submitUserOnlyCustomChallengePost({
    challengeId: challenge.id,
    hostUsername: challenge.hostUsername,
    ruleLabel: challenge.ruleLabel,
    ruleDescription: challenge.ruleDescription,
    hostTimeDisplay: formatMs(challenge.hostTimeMs),
    allowRunAsUser: body.allowRunAsUser !== false,
  });

  if (published.postId) {
    challenge.postId = published.postId;
    challenge.postUrl = published.postUrl;
    await Promise.all([
      saveCustomChallenge(challenge),
      redis.set(REDIS_KEYS.postCustomChallenge(published.postId), challenge.id, {
        expiration: new Date(challenge.expiresAt + 86400 * 1000),
      }),
    ]);
  }

  const view = await getCustomChallengeView({
    id: challenge.id,
    viewerUserId: player.userId,
    dayKey: getUtcDayKey(),
  });

  return c.json(
    {
      postedAs: published.postedAs,
      postId: published.postId,
      postUrl: published.postUrl,
      view,
    },
    200
  );
});

v14Routes.post('/custom/join', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required to join.' }, 401);

  const body = await c.req.json<{ challengeId?: string }>();
  if (!body.challengeId) return c.json({ error: 'Missing challengeId.' }, 400);

  const prof = await getOrCreateProfile({
    userId: player.userId,
    username: player.username,
    snoovatarUrl: player.snoovatarUrl,
  });

  const outcome = await joinOrRequestCustomChallenge({
    challengeId: body.challengeId,
    user: prof,
  });
  if (!outcome.ok) return c.json({ error: outcome.error }, 400);

  const view = await getCustomChallengeView({
    id: outcome.challenge.id,
    viewerUserId: player.userId,
    dayKey: getUtcDayKey(),
  });
  return c.json({ joinStatus: outcome.status, view }, 200);
});

v14Routes.post('/custom/decide', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required.' }, 401);

  const body = await c.req.json<{
    challengeId?: string;
    targetUserId?: string;
    decision?: 'approve' | 'decline';
  }>();
  if (!body.challengeId || !body.targetUserId || !body.decision) {
    return c.json({ error: 'Missing parameters.' }, 400);
  }

  const outcome = await decideCustomChallengeParticipant({
    challengeId: body.challengeId,
    hostUserId: player.userId,
    targetUserId: body.targetUserId,
    decision: body.decision,
  });
  if (!outcome.ok) return c.json({ error: outcome.error }, 400);

  const view = await getCustomChallengeView({
    id: outcome.challenge.id,
    viewerUserId: player.userId,
    dayKey: getUtcDayKey(),
  });
  return c.json({ view }, 200);
});

v14Routes.post('/custom/request-live', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required.' }, 401);

  const body = await c.req.json<{ challengeId?: string }>();
  if (!body.challengeId) return c.json({ error: 'Missing challengeId.' }, 400);

  const challenge = await getCustomChallenge(body.challengeId);
  if (!challenge) return c.json({ error: 'Challenge not found.' }, 404);
  if (challenge.hostUserId === player.userId) {
    return c.json({ error: 'Host cannot request live 1v1 with themselves.' }, 400);
  }

  const nowMs = Date.now();
  const prof = await getOrCreateProfile({
    userId: player.userId,
    username: player.username,
    snoovatarUrl: player.snoovatarUrl,
  });

  // Create a direct Friend Room hosted by the challenger with matching sequence mode
  const seqMode: SequenceMode = challenge.ruleId === 'reverse' ? 'reverse' : 'classic';
  const room = await createFriendRoom(
    {
      userId: prof.userId,
      username: prof.username,
      snoovatarUrl: prof.snoovatarUrl,
      countryCode: prof.countryCode,
      rating: prof.rating,
      isBot: false,
      recentTimes: prof.recentTimes,
    },
    seqMode,
    3
  );

  challenge.liveInviteRoomByUser = {
    ...(challenge.liveInviteRoomByUser ?? {}),
    [player.userId]: room.code,
  };
  await Promise.all([
    saveCustomChallenge(challenge, nowMs),
    realtime.send(getUserRealtimeChannel(challenge.hostUserId), {
      type: 'custom_live_request',
      challengeId: challenge.id,
      roomCode: room.code,
      fromUsername: prof.username,
    }),
  ]);

  const view = await getCustomChallengeView({
    id: challenge.id,
    viewerUserId: player.userId,
    dayKey: getUtcDayKey(nowMs),
    nowMs,
  });

  return c.json({ roomCode: room.code, view }, 200);
});

// ---------- Voice Welcome & Daily Explainer Persistence (v0.0.15) ----------

v14Routes.post('/voice/welcome-seen', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ ok: true, persisted: false }, 200);
  await markVoiceWelcomeSeen(player.userId);
  return c.json({ ok: true, persisted: true }, 200);
});

v14Routes.post('/voice/explainer-seen', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ ok: true, persisted: false }, 200);
  const body = await c.req.json<{ dayKey?: string; mode?: string }>().catch(() => ({
    dayKey: undefined,
    mode: undefined,
  }));
  const dayKey = body.dayKey && isValidDayKey(body.dayKey) ? body.dayKey : getUtcDayKey();
  const validModes: ExplainerChallengeKind[] = ['solo', '1v1', 'twist', 'troll', 'cup'];
  if (!body.mode || !validModes.includes(body.mode as ExplainerChallengeKind)) {
    return c.json({ error: 'Invalid explainer mode.' }, 400);
  }
  await markVoiceExplainerSeen(player.userId, dayKey, body.mode as ExplainerChallengeKind);
  return c.json({ ok: true, persisted: true }, 200);
});
