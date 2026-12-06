import { Hono } from 'hono';
import { context, redis } from '@devvit/web/server';
import { DAILY_BOSSES, pickBossForDay } from '../../shared/bosses';
import {
  formatChallengeSuggestionComment,
  isRedditSafeChallengeText,
  sanitizeUserVisibleText,
  type SuggestedChallengeRule,
} from '../../shared/communityChallenge';
import type { DevvitClientPlatform } from '../../shared/types';
import {
  getUtcDayKey,
  getUtcMonthKey,
  getYesterdayDayKey,
  isValidDayKey,
} from '../../shared/calendar';
import { BOARD_CONFIG, ELO_CONFIG, GAME_CONFIG } from '../../shared/config';
import { resolveCustomChallengeIdForPost } from '../../shared/challengeRouting';
import {
  analyzeKeyLogHeatmap,
  countBeatenGhosts,
  extractOffsetsFromKeyLog,
} from '../../shared/ghosts';
import { computePercentileFaster, evaluateSoloAttempt } from '../../shared/scoring';
import { generateSequence, getDailySoloSequence } from '../../shared/sequences';
import {
  buildTwistBossGhost,
  didBeatDailyBoss,
  evaluateTwistKeyLog,
  getTwistSequence,
  getTwistSpecById,
  getTwistSpecByRuleId,
} from '../../shared/twists';
import { getRuleById } from '../../shared/rules';
import { isValidMusicTrackId, type MusicTrackId } from '../../shared/musicTracks';
import { sanitizeFriendTauntConfig } from '../../shared/taunts';
import { describeValidationRejection, validateKeyLog } from '../../shared/validation';
import type {
  BoardTabId,
  ChallengeSuggestRequest,
  CupFinishMatchRequest,
  FriendRoomCreateRequest,
  InitPayload,
  KeyLogEntry,
  MatchEmote,
  QueueType,
  RaceInputMode,
  RaceStartRequest,
  RankingScope,
  ShareRequest,
  SoloFinishRequest,
  SoloFinishResponse,
  TwistFinishRequest,
  TwistFinishResponse,
  TwistStartResponse,
} from '../../shared/types';
import {
  cancelCupReminder,
  getCupReminderStatus,
  setCupReminder,
} from '../core/cupReminder';
import {
  abandonActiveCupSession,
  getActiveCupSessionForInit,
  getCupMatchWatchData,
  getCupSummaryForInit,
  getCupTournamentView,
  joinTodaysCup,
  markCupMatchReady,
  startCupMatchSession,
  startCupRoundCountdown,
  submitCupMatchFinish,
  submitCupRoundFinish,
  syncCupMatchSessionState,
} from '../core/cupEngine';
import {
  abandonBotDojoSession,
  getActiveDojoSessionForInit,
  markBotDojoReady,
  startBotDojoRoundCountdown,
  startBotDojoSession,
  submitBotDojoRoundFinish,
  syncBotDojoSession,
} from '../core/dojoEngine';
import {
  forfeitActiveMatch,
  fetchSyncedMatchState,
  markMatchPlayerReady,
  recordMatchHeartbeat,
  relayMatchEmote,
  relayMatchProgress,
  requestMatchRematch,
  setMatchPlayerPresence,
  submitMatchRoundFinish,
} from '../core/matchEngine';
import {
  acceptOfferedBotMatch,
  createFriendRoom,
  getFriendRoomStatus,
  joinFriendRoom,
  joinMatchmakingQueue,
  leaveMatchmakingQueue,
  pollQueueStatus,
} from '../core/matchmaking';
import { getEffectiveDailyMetadata, getOrAssignPostNumber } from '../core/post';
import {
  ensurePinnedDailyResultsComment,
  resolveCurrentRedditPlayer,
  submitChallengeSuggestionComment,
  submitDailyShareComment,
  syncPinnedResultsAfterDailyFinish,
  syncUserRankedAndCupFlair,
  updateFlairAfterDailyCompletion,
} from '../core/redditHelpers';
import {
  REDIS_KEYS,
  type StoredRaceToken,
  type StoredTwistToken,
  appendNormalizedRecentTime,
  appendProfileRecentMatch,
  applyDailyCompletionStreak,
  checkRateLimit,
  consumeRaceToken,
  consumeTwistRaceToken,
  createRandomId,
  fetchAllBoards,
  fetchBoard,
  getDuelDailyStatus,
  getFeedActivityStats,
  getFeedTopGhosts,
  getOrLockDailySchedule,
  getProfile,
  getRankedStanding,
  getSoloGhostPack,
  getSoloStatus,
  getTrollStatus,
  getTwistBossTargetForDay,
  peekUnusedRaceTokenByKey,
  getTwistStatus,
  getVoiceSessionState,
  incrementHumanWinsBoards,
  issueRaceToken,
  issueTwistRaceToken,
  markPlayerRacedToday,
  mergePlayerLetterStats,
  recordFlaggedRun,
  recordGhostRun,
  recordProfileModePb,
  recordSoloDailyBoardEntry,
  recordTwistDailyFinish,
  saveUserRulePbGhostIfFaster,
  triggerSoloRaceCountdown,
  tryAcquireAtomicLock,
  updatePlayerCountry,
  updatePlayerPreferences,
  updateSprintPbIfFaster,
} from '../core/redisStore';
import { getCustomChallengeView } from '../core/customChallengeStore';
import { v14Routes } from './v14Routes';

export const api = new Hono();
api.route('/', v14Routes);

function isEvergreenDemoPost(postData: unknown): boolean {
  if (!postData || typeof postData !== 'object') return false;
  if ('demoPost' in postData && postData.demoPost === true) return true;
  if ('evergreen' in postData && postData.evergreen === true) return true;
  return false;
}

function readDayKeyFromPostData(postData: unknown): string | null {
  if (isEvergreenDemoPost(postData)) return null;
  if (!postData || typeof postData !== 'object') return null;
  if ('dayKey' in postData && typeof postData.dayKey === 'string' && isValidDayKey(postData.dayKey)) {
    return postData.dayKey;
  }
  return null;
}

function readRoomCodeFromPostData(postData: unknown): string | null {
  if (!postData || typeof postData !== 'object') return null;
  if ('roomCode' in postData && typeof postData.roomCode === 'string') {
    return postData.roomCode.trim().toUpperCase();
  }
  return null;
}

function readPostNumberFromPostData(postData: unknown): number | null {
  if (!postData || typeof postData !== 'object') return null;
  if (
    'postNumber' in postData &&
    typeof postData.postNumber === 'number' &&
    Number.isFinite(postData.postNumber) &&
    postData.postNumber >= 1
  ) {
    return Math.floor(postData.postNumber);
  }
  return null;
}

function buildPostUrl(subredditName: string | undefined, postId: string | null): string | null {
  if (!subredditName || !postId) return null;
  const bareId = postId.replace(/^t3_/, '');
  return `https://www.reddit.com/r/${subredditName}/comments/${bareId}`;
}

function detectServerDevvitClientPlatform(params: {
  devvitUa?: string | undefined;
  userAgent?: string | undefined;
}): DevvitClientPlatform {
  const ctxClient = (context as { client?: { name?: string } }).client?.name?.toUpperCase();
  if (ctxClient === 'ANDROID') return 'android-app';
  if (ctxClient === 'IOS') return 'ios-app';
  const combined = `${params.devvitUa ?? ''} ${params.userAgent ?? ''}`;
  if (/Reddit(?:App)?/i.test(combined)) {
    return /Android/i.test(combined) ? 'android-app' : 'ios-app';
  }
  return 'unknown';
}

api.get('/time', (c) => {
  return c.json({ serverNow: Date.now() }, 200);
});

api.get('/init', async (c) => {
  const nowMs = Date.now();
  const todayKey = getUtcDayKey(nowMs);
  const postId = context.postId ?? null;
  const subredditName = context.subredditName ?? null;
  const clientPlatform = detectServerDevvitClientPlatform({
    devvitUa: c.req.header('devvit-user-agent'),
    userAgent: c.req.header('user-agent'),
  });

  const evergreenDemoPost = isEvergreenDemoPost(context.postData);
  let postDayKey = readDayKeyFromPostData(context.postData);
  if (!evergreenDemoPost && !postDayKey && postId) {
    const storedDay = await redis.get(REDIS_KEYS.postDay(postId));
    if (storedDay && isValidDayKey(storedDay)) {
      postDayKey = storedDay;
    }
  }
  const activePostDayKey: string = postDayKey ?? todayKey;

  const resolvedPlayer = await resolveCurrentRedditPlayer();
  const profile = resolvedPlayer ? await getProfile(resolvedPlayer.userId) : null;
  const viewerId = profile?.userId ?? resolvedPlayer?.userId ?? null;

  const rawQueryChallengeId = c.req.query('challenge')?.trim() || null;
  const queryChallengeId =
    rawQueryChallengeId && /^cc_[a-z0-9_]{6,48}$/i.test(rawQueryChallengeId)
      ? rawQueryChallengeId
      : null;
  const rawQueryRoomCode = c.req.query('room')?.trim().toUpperCase() || null;
  const queryRoomCode =
    rawQueryRoomCode && /^[A-Z0-9]{5}$/.test(rawQueryRoomCode) ? rawQueryRoomCode : null;
  const customChallengeId = await resolveCustomChallengeIdForPost({
    queryChallengeId,
    postData: context.postData,
    postId,
    readPostMapping: (keyId) => redis.get(REDIS_KEYS.postCustomChallenge(keyId)),
  });
  const isPastDayPost = customChallengeId ? false : activePostDayKey !== todayKey;
  const boardMonthKey = getUtcMonthKey(activePostDayKey);
  const inviteRoomCode = queryRoomCode ?? readRoomCodeFromPostData(context.postData);

  const [
    todayPostNumber,
    postDayNumber,
    todayPostId,
    soloStatus,
    duelStatus,
    twistStatus,
    trollStatus,
    cupSummary,
    boards,
    activity,
    rankedStanding,
    customChallenge,
    activeMatch,
    activeCupSession,
    activeDojoSession,
  ] = await Promise.all([
    getOrAssignPostNumber(todayKey, false),
    activePostDayKey === todayKey
      ? getOrAssignPostNumber(todayKey, false)
      : getOrAssignPostNumber(activePostDayKey, false),
    redis.get(REDIS_KEYS.dailyPost(todayKey)),
    getSoloStatus(viewerId, todayKey),
    getDuelDailyStatus(viewerId, todayKey),
    getTwistStatus(viewerId, todayKey),
    getTrollStatus(viewerId, todayKey),
    getCupSummaryForInit(todayKey, viewerId, nowMs),
    fetchAllBoards(viewerId, activePostDayKey, boardMonthKey),
    getFeedActivityStats(activePostDayKey),
    profile ? getRankedStanding(profile) : Promise.resolve(null),
    customChallengeId
      ? getCustomChallengeView({
          id: customChallengeId,
          viewerUserId: viewerId,
          dayKey: todayKey,
          nowMs,
        })
      : Promise.resolve(null),
    viewerId && !isPastDayPost && !customChallengeId
      ? (async () => {
          const mid = await redis.get(REDIS_KEYS.userMatch(viewerId));
          if (!mid) return null;
          const synced = await fetchSyncedMatchState(mid, viewerId);
          if (!synced || synced.status === 'finished' || synced.status === 'cancelled') {
            return null;
          }
          return synced;
        })()
      : Promise.resolve(null),
    viewerId && !isPastDayPost && !customChallengeId
      ? getActiveCupSessionForInit(viewerId, todayKey, nowMs)
      : Promise.resolve(null),
    viewerId && !isPastDayPost && !customChallengeId
      ? getActiveDojoSessionForInit(viewerId, nowMs)
      : Promise.resolve(null),
  ]);

  const rawPostNum = readPostNumberFromPostData(context.postData);
  // Trust the post's own stored postNumber (from when its "AtoZ Day N" title was created)
  // so old posts and new posts always show the exact same day number on title and card.
  const postNumber = rawPostNum ?? postDayNumber;
  const [daily, postDaily, postedCommentLock] = await Promise.all([
    getEffectiveDailyMetadata(todayKey, todayPostNumber),
    getEffectiveDailyMetadata(activePostDayKey, postNumber),
    viewerId ? redis.get(REDIS_KEYS.postResultLock(activePostDayKey, viewerId)) : Promise.resolve(undefined),
  ]);
  const activeRuleIds = [
    postDaily.solo.ruleId,
    postDaily.duel.ruleId,
    twistStatus.twist.ruleId,
    'troll:gremlin',
    'cup:daily',
    'duel:ranked',
    ...(customChallenge ? [customChallenge.challenge.canonicalRuleId] : []),
  ];
  const [voiceState, topGhosts] = await Promise.all([
    getVoiceSessionState(viewerId, activePostDayKey, activeRuleIds),
    getFeedTopGhosts(
      activePostDayKey,
      postDaily.solo.letterCount,
      boards['today-solo'].rows
    ),
  ]);

  const effectiveTodayPostId = todayPostId ?? (!isPastDayPost ? postId : null);

  const payload: InitPayload = {
    loggedIn: Boolean(profile),
    serverNow: nowMs,
    clientPlatform,
    postId,
    postDayKey: activePostDayKey,
    todayKey,
    isPastDayPost,
    todayPostId: effectiveTodayPostId,
    todayPostUrl: buildPostUrl(context.subredditName, effectiveTodayPostId),
    subredditName,
    postNumber,
    racedTodayCount: activity.racedTodayCount,
    liveDuelsCount: activity.liveDuelsCount,
    topGhosts,
    rankedStanding,
    daily,
    postDaily,
    profile,
    soloStatus,
    duelStatus,
    twistStatus,
    trollStatus,
    cupSummary,
    inviteRoomCode,
    postCustomChallengeId: customChallengeId,
    customChallenge,
    postedResultToday: Boolean(postedCommentLock),
    voiceState,
    activeMatch,
    activeCupSession,
    activeDojoSession,
    boards,
  };

  c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
  return c.json(payload, 200);
});

api.get('/boards', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  const viewerId = player?.userId ?? null;
  const rawDayKey = c.req.query('dayKey');
  const dayKey = rawDayKey && isValidDayKey(rawDayKey) ? rawDayKey : getUtcDayKey();
  const monthKey = getUtcMonthKey(dayKey);
  const tab = c.req.query('tab');
  const scopeRaw = c.req.query('scope');
  const filterCode = c.req.query('filter');
  const scope: RankingScope | undefined =
    scopeRaw === 'continent' || scopeRaw === 'country' || scopeRaw === 'world'
      ? scopeRaw
      : undefined;

  const validTabs: BoardTabId[] = [
    'today-solo',
    'today-1v1',
    'today-twist',
    'today-troll',
    'wins-today',
    'wins-month',
    'cup-wins',
    'ranked',
    'sprint',
  ];

  c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (tab && validTabs.includes(tab as BoardTabId)) {
    const board = await fetchBoard(tab as BoardTabId, viewerId, dayKey, monthKey, scope, filterCode);
    return c.json(board, 200);
  }

  const all = await fetchAllBoards(viewerId, dayKey, monthKey);
  return c.json(all, 200);
});

api.post('/profile/country', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in to update your country.' }, 401);
  }
  const body = await c.req.json<{ countryCode?: string }>();
  if (!body.countryCode || typeof body.countryCode !== 'string') {
    return c.json({ error: 'Missing countryCode.' }, 400);
  }

  const res = await updatePlayerCountry({
    userId: player.userId,
    countryCode: body.countryCode,
  });
  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  const standing = await getRankedStanding(res.profile);
  return c.json({ profile: res.profile, standing }, 200);
});

api.post('/profile/preferences', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const body = await c.req.json<{
    showRankFlair?: boolean;
    challengeLeadAlerts?: boolean;
    musicTrackId?: MusicTrackId;
    musicVolume?: number;
    musicEnabled?: boolean;
    battleMusicInMatches?: boolean;
  }>();
  const hasShowRankFlair = typeof body.showRankFlair === 'boolean';
  const hasLeadAlerts = typeof body.challengeLeadAlerts === 'boolean';
  const hasMusicTrack = isValidMusicTrackId(body.musicTrackId);
  const hasMusicVolume =
    typeof body.musicVolume === 'number' && Number.isFinite(body.musicVolume);
  const hasMusicEnabled = typeof body.musicEnabled === 'boolean';
  const hasBattleMusic = typeof body.battleMusicInMatches === 'boolean';

  if (
    !hasShowRankFlair &&
    !hasLeadAlerts &&
    !hasMusicTrack &&
    !hasMusicVolume &&
    !hasMusicEnabled &&
    !hasBattleMusic
  ) {
    return c.json({ error: 'Invalid preferences payload.' }, 400);
  }
  const updated = await updatePlayerPreferences({
    userId: player.userId,
    ...(hasShowRankFlair ? { showRankFlair: body.showRankFlair } : {}),
    ...(hasLeadAlerts ? { challengeLeadAlerts: body.challengeLeadAlerts } : {}),
    ...(hasMusicTrack ? { musicTrackId: body.musicTrackId } : {}),
    ...(hasMusicVolume
      ? { musicVolume: Math.max(0, Math.min(1, Number(body.musicVolume))) }
      : {}),
    ...(hasMusicEnabled ? { musicEnabled: body.musicEnabled } : {}),
    ...(hasBattleMusic ? { battleMusicInMatches: body.battleMusicInMatches } : {}),
  });
  if (hasShowRankFlair) {
    await syncUserRankedAndCupFlair(player.userId).catch(() => false);
  }
  return c.json({ profile: updated }, 200);
});

api.post('/race/start', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in to Reddit to start an official race.' }, 401);
  }

  const body = await c.req.json<RaceStartRequest>();
  const mode = body.mode === 'sprint' ? 'sprint' : 'solo-daily';
  const dayKey = getUtcDayKey();
  const postNumber = await getOrAssignPostNumber(dayKey, false);
  const daily = await getEffectiveDailyMetadata(dayKey, postNumber);

  let sequence: string[];
  let limitMs: number | null = null;
  let runs = 1;
  let isPractice = false;
  let challengeName = 'Solo Sprint';
  let soloKind = mode === 'solo-daily' ? daily.solo.kind : undefined;
  let ruleId = 'solo:classic-sprint';
  let explainerClipId =
    getRuleById('solo:classic-sprint')?.explainerClipId ?? 'explain_solo_classic_sprint';
  let suddenDeath = false;
  let blindAfterIndex: number | undefined;
  let requireShift = false;
  let typoTaxMs: number | undefined;
  let memoryFlashMs: number | undefined;
  let countdownSprint = false;
  let clickOnly = false;
  let mirrored = false;

  if (mode === 'solo-daily') {
    const soloDone = await redis.get(REDIS_KEYS.soloDone(dayKey, player.userId));
    isPractice = Boolean(soloDone);
    sequence = getDailySoloSequence(dayKey, daily.solo.kind);
    limitMs = daily.solo.limitMs;
    runs = daily.solo.runs;
    challengeName = daily.solo.name;
    soloKind = daily.solo.kind;
    ruleId = daily.solo.ruleId;
    explainerClipId = daily.solo.explainerClipId;
    suddenDeath = Boolean(daily.solo.suddenDeath);
    blindAfterIndex = daily.solo.blindAfterIndex ?? undefined;
    requireShift = Boolean(daily.solo.requireShift);
    typoTaxMs = daily.solo.typoTaxMs;
    memoryFlashMs = daily.solo.memoryFlashMs;
    countdownSprint = Boolean(daily.solo.countdownSprint);
    clickOnly = Boolean(daily.solo.clickOnly || daily.solo.mirrored);
    mirrored = Boolean(daily.solo.mirrored);
  } else {
    sequence = generateSequence('classic', { runs: 1 });
  }

  const issued = await issueRaceToken({
    userId: player.userId,
    ruleId,
    explainerClipId,
    mode,
    soloKind,
    suddenDeath,
    blindAfterIndex,
    requireShift,
    typoTaxMs,
    memoryFlashMs,
    countdownSprint,
    clickOnly,
    mirrored,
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

  const fullProfile = await getProfile(player.userId);
  const ghosts = fullProfile
    ? await getSoloGhostPack({
        mode,
        dayKey,
        viewer: fullProfile,
        letterCount: sequence.length,
      })
    : [];

  return c.json(
    {
      raceId: issued.token.raceId,
      ruleId: issued.token.ruleId,
      explainerClipId: issued.token.explainerClipId,
      mode: issued.token.mode,
      soloKind: issued.token.soloKind,
      suddenDeath: issued.token.suddenDeath,
      blindAfterIndex: issued.token.blindAfterIndex,
      requireShift: issued.token.requireShift,
      typoTaxMs: issued.token.typoTaxMs,
      memoryFlashMs: issued.token.memoryFlashMs,
      countdownSprint: issued.token.countdownSprint,
      clickOnly: issued.token.clickOnly,
      mirrored: issued.token.mirrored,
      dayKey: issued.token.dayKey,
      sequence: issued.token.sequence,
      serverStartAt: null,
      limitMs: issued.token.limitMs,
      runs: issued.token.runs,
      isPractice: issued.token.isPractice,
      challengeName: issued.token.challengeName,
      postNumber,
      ghosts,
      pbOffsetsMs:
        fullProfile?.pbOffsetsMs && fullProfile.pbOffsetsMs.length === sequence.length
          ? fullProfile.pbOffsetsMs
          : null,
    },
    200
  );
});

api.post('/race/go', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const body = await c.req.json<{ raceId?: string }>();
  if (!body.raceId || typeof body.raceId !== 'string') {
    return c.json({ error: 'Missing raceId.' }, 400);
  }
  const res = await triggerSoloRaceCountdown(body.raceId, player.userId);
  if (!res) {
    return c.json({ error: 'Race token not found or already used.' }, 409);
  }
  return c.json(res, 200);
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

  const raceKey = REDIS_KEYS.race(body.raceId);
  const inflightKey = `${raceKey}:inflight`;
  if (!(await tryAcquireAtomicLock(inflightKey, 15))) {
    return c.json({ error: 'Submission already in progress. Please wait.' }, 409);
  }

  try {
  const peekedToken = await peekUnusedRaceTokenByKey<StoredRaceToken>(raceKey, player.userId);
  if (!peekedToken || peekedToken.serverStartAt === null) {
    return c.json({ error: 'Invalid, expired, or already-used raceId.' }, 409);
  }
  const token = { ...peekedToken, serverStartAt: peekedToken.serverStartAt };
  const nowMs = Date.now();
  const keyLog: KeyLogEntry[] = Array.isArray(body.keyLog) ? body.keyLog : [];
  const soloSuddenDeathFailed = Boolean(token.suddenDeath && keyLog.some((e) => !e[2]));
  const allowIncomplete = Boolean(body.timedOut || soloSuddenDeathFailed || token.countdownSprint);

  const requiredMistakeStunMs =
    token.typoTaxMs && token.typoTaxMs > 0 ? 0 : undefined;

  const validation = validateKeyLog({
    keyLog,
    expectedLength: token.sequence.length,
    startedAtMs: token.serverStartAt,
    serverNowMs: nowMs,
    falseStarted: Boolean(body.falseStarted),
    allowIncomplete,
    clickOnly: Boolean(token.clickOnly || token.mirrored),
    inputMode: body.inputMode,
    mistakeStunMs: requiredMistakeStunMs,
    maxWallClockLagMs: 12_000,
    maxKeyTimestampMs: token.limitMs ? token.limitMs + 2_000 : undefined,
  });

  if (!validation.valid) {
    console.warn(
      `[solo-finish] REJECTED user=${player.username} userId=${player.userId} mode=${token.mode} dayKey=${token.dayKey} ruleId=${token.ruleId} reason=${validation.reason} keyCount=${keyLog.length}`
    );
    return c.json(
      {
        error: describeValidationRejection(validation.reason),
        reason: validation.reason,
      },
      400
    );
  }

  const typoPenaltyMs =
    token.typoTaxMs && token.typoTaxMs > 0 ? validation.mistakesInLog * token.typoTaxMs : 0;
  const rawCountdownEqMs =
    token.countdownSprint && validation.reachedIndex > 0
      ? Math.round((10_000 / Math.max(1, validation.reachedIndex)) * 26)
      : null;
  if (rawCountdownEqMs !== null && rawCountdownEqMs < 1_500) {
    return c.json({ error: 'Validation rejected: too-fast', reason: 'too-fast' }, 400);
  }
  const effectiveTimeMs = token.countdownSprint
    ? rawCountdownEqMs
    : validation.timeMs !== null
      ? validation.timeMs + typoPenaltyMs
      : null;
  const effectiveFlaggedUnverified = Boolean(
    validation.flaggedUnverified ||
      (rawCountdownEqMs !== null && rawCountdownEqMs < 2_600)
  );

  const evalRes = token.countdownSprint
    ? {
        completed: validation.reachedIndex > 0,
        passed: validation.reachedIndex > 0,
      }
    : evaluateSoloAttempt({
        completedSequence: !soloSuddenDeathFailed && validation.completed,
        validTimeMs: soloSuddenDeathFailed ? null : effectiveTimeMs,
        limitMs: token.limitMs,
      });

  const practiceGuideUsed = Boolean(body.practiceGuideUsed);

  // v0.0.18 Section 4: Runs with Practice key guide NEVER save scores, ghosts, PBs, or Career stats.
  if (practiceGuideUsed) {
    const existingProfile = (await getProfile(player.userId, nowMs)) ?? {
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
    const totalPlayers = await redis.zCard(
      token.mode === 'solo-daily' ? REDIS_KEYS.lbSolo(token.dayKey) : REDIS_KEYS.lbSprint
    );
    const unscoredResponse: SoloFinishResponse = {
      accepted: true,
      unverified: false,
      timeMs: effectiveTimeMs,
      completed: evalRes.completed,
      passed: token.mode === 'sprint' ? validation.completed : evalRes.passed,
      limitMs: token.limitMs,
      reachedIndex: validation.reachedIndex,
      totalLetters: token.sequence.length,
      accuracyPct: validation.accuracyPct,
      isOfficialFirstFinish: false,
      isPractice: true,
      isNewPb: false,
      rank: null,
      totalPlayers,
      percentileFaster: null,
      streak: existingProfile.streak,
      bestStreak: existingProfile.bestStreak,
      ghostsBeaten: 0,
      ghostsTotal: 0,
      enteredTop5Today: false,
      tookRank1Today: false,
      canShare: false,
      sharedToday: false,
      profile: existingProfile,
    };
    await consumeRaceToken(body.raceId, player.userId);
    return c.json(unscoredResponse, 200);
  }

  await markPlayerRacedToday(token.dayKey, player.userId);

  const offsetsMs = extractOffsetsFromKeyLog(keyLog);
  const heat = analyzeKeyLogHeatmap(token.sequence, keyLog);
  if (Object.keys(heat.aggregatedByLetter).length > 0) {
    await mergePlayerLetterStats(player.userId, heat.aggregatedByLetter);
  }

  if (evalRes.completed && effectiveTimeMs !== null && !effectiveFlaggedUnverified) {
    await appendNormalizedRecentTime(player.userId, effectiveTimeMs, token.sequence.length);
    if (offsetsMs.length > 0 && !token.countdownSprint) {
      await saveUserRulePbGhostIfFaster({
        userId: player.userId,
        username: player.username,
        snoovatarUrl: player.snoovatarUrl,
        ruleId: token.ruleId || (token.mode === 'sprint' ? 'custom:classic' : `solo:${token.soloKind ?? 'classic-sprint'}`),
        timeMs: effectiveTimeMs,
        offsetsMs,
        nowMs,
      }).catch(() => undefined);
      if (token.mode === 'sprint' || token.ruleId === 'solo:classic-sprint' || token.ruleId === 'solo:beat-the-clock') {
        await saveUserRulePbGhostIfFaster({
          userId: player.userId,
          username: player.username,
          snoovatarUrl: player.snoovatarUrl,
          ruleId: 'custom:classic',
          timeMs: effectiveTimeMs,
          offsetsMs,
          nowMs,
        }).catch(() => undefined);
      }
    }
  }

  const existingProfileForGhosts = await getProfile(player.userId);
  const raceGhosts = existingProfileForGhosts
    ? await getSoloGhostPack({
        mode: token.mode,
        dayKey: token.dayKey,
        viewer: existingProfileForGhosts,
        letterCount: token.sequence.length,
      })
    : [];
  const beatenStats = countBeatenGhosts(effectiveTimeMs, evalRes.completed, raceGhosts);

  let isOfficialFirstFinish = false;
  let improvedToday = false;
  let officialBestTimeMs: number | null = null;
  let isPractice = token.isPractice;
  let isNewPb = false;
  let rank: number | null = null;
  let totalPlayers = await redis.zCard(
    token.mode === 'solo-daily' ? REDIS_KEYS.lbSolo(token.dayKey) : REDIS_KEYS.lbSprint
  );
  let percentileFaster: number | null = null;

  if (token.mode === 'solo-daily') {
    if (evalRes.passed && effectiveTimeMs !== null) {
      if (!effectiveFlaggedUnverified && !token.countdownSprint) {
        await recordGhostRun({
          mode: 'solo-daily',
          dayKey: token.dayKey,
          userId: player.userId,
          username: player.username,
          snoovatarUrl: player.snoovatarUrl,
          totalMs: effectiveTimeMs,
          offsetsMs,
        });
      }

      const boardRes = await recordSoloDailyBoardEntry({
        userId: player.userId,
        dayKey: token.dayKey,
        timeMs: effectiveTimeMs,
        unverified: effectiveFlaggedUnverified,
        nowMs,
      });
      isOfficialFirstFinish = boardRes.isFirstFinish;
      improvedToday = boardRes.improved;
      officialBestTimeMs = boardRes.bestTimeMs;
      isPractice = !boardRes.recorded;
      if (boardRes.improved && !boardRes.isFirstFinish) {
        isNewPb = true;
      }
      rank = boardRes.rank;
      totalPlayers = boardRes.totalPlayers;
      percentileFaster =
        rank !== null ? computePercentileFaster(rank, totalPlayers) : null;

      console.info(
        `[solo-finish] SAVED user=${player.username} userId=${player.userId} dayKey=${token.dayKey} ruleId=${token.ruleId} timeMs=${effectiveTimeMs} rawMs=${validation.timeMs} mistakes=${validation.mistakesInLog} recorded=${boardRes.recorded} improved=${boardRes.improved} first=${boardRes.isFirstFinish} bestMs=${boardRes.bestTimeMs} rank=${String(rank)}/${totalPlayers} unverified=${effectiveFlaggedUnverified}`
      );

      if (boardRes.recorded && effectiveFlaggedUnverified) {
        await recordFlaggedRun({
          id: createRandomId('flag'),
          userId: player.userId,
          username: player.username,
          mode: 'solo-daily',
          dayKey: token.dayKey,
          timeMs: effectiveTimeMs,
          equivalent26Ms: validation.equivalent26Ms ?? effectiveTimeMs,
          letterCount: token.sequence.length,
          scoreValue: effectiveTimeMs,
          boardKey: REDIS_KEYS.lbSolo(token.dayKey),
          lockKey: REDIS_KEYS.soloDone(token.dayKey, player.userId),
          createdAt: nowMs,
          status: 'pending',
        });
      } else if (boardRes.isFirstFinish && !effectiveFlaggedUnverified) {
        const yesterdayKey = getYesterdayDayKey(token.dayKey);
        const streakRes = await applyDailyCompletionStreak(
          player.userId,
          token.dayKey,
          yesterdayKey
        );
        await updateFlairAfterDailyCompletion({
          userId: player.userId,
          username: player.username,
          dayKey: token.dayKey,
          streak: streakRes.streak,
        });
      }

      if (!effectiveFlaggedUnverified && !token.countdownSprint) {
        const sprintCandidateMs =
          token.sequence.length === GAME_CONFIG.alphabetLength
            ? effectiveTimeMs
            : (validation.equivalent26Ms ?? effectiveTimeMs);
        await updateSprintPbIfFaster(
          player.userId,
          sprintCandidateMs,
          false,
          nowMs,
          token.sequence.length === GAME_CONFIG.alphabetLength ? offsetsMs : undefined
        );
      }

      if (boardRes.recorded && !effectiveFlaggedUnverified && (rank === null || rank <= 3)) {
        await syncPinnedResultsAfterDailyFinish({
          dayKey: token.dayKey,
          postIdFallback: context.postId,
        });
      }
    } else {
      console.info(
        `[solo-finish] NOT_PASSED user=${player.username} userId=${player.userId} dayKey=${token.dayKey} ruleId=${token.ruleId} timeMs=${String(effectiveTimeMs)} limitMs=${String(token.limitMs)} completed=${evalRes.completed}`
      );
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
      if (!validation.flaggedUnverified) {
        await recordGhostRun({
          mode: 'sprint',
          dayKey: token.dayKey,
          userId: player.userId,
          username: player.username,
          snoovatarUrl: player.snoovatarUrl,
          totalMs: validation.timeMs,
          offsetsMs,
        });
      }

      const pbRes = await updateSprintPbIfFaster(
        player.userId,
        validation.timeMs,
        validation.flaggedUnverified,
        nowMs,
        offsetsMs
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

  if (!validation.flaggedUnverified && evalRes.completed && effectiveTimeMs !== null) {
    const pbKey =
      token.mode === 'sprint'
        ? 'sprint:classic'
        : `solo:${token.soloKind ?? 'daily'}`;
    await recordProfileModePb({
      userId: player.userId,
      key: pbKey,
      label: token.mode === 'sprint' ? 'Solo Sprint' : `Solo · ${token.challengeName}`,
      timeMs: effectiveTimeMs,
      dayKey: token.dayKey,
    });
  }
  await appendProfileRecentMatch(player.userId, {
    id: token.raceId,
    mode: token.mode === 'sprint' ? 'sprint' : 'solo',
    ruleName: token.challengeName,
    result: (token.mode === 'sprint' ? validation.completed : evalRes.passed) ? 'win' : 'loss',
    timeMs: effectiveTimeMs,
    dayKey: token.dayKey,
    atMs: nowMs,
  });

  const [updatedProfile, shareLocked, updatedBoard] = await Promise.all([
    getProfile(player.userId),
    token.mode === 'solo-daily'
      ? redis.get(REDIS_KEYS.shareLock(token.dayKey, 'solo-daily', player.userId))
      : Promise.resolve(undefined),
    fetchBoard(
      token.mode === 'solo-daily' ? 'today-solo' : 'sprint',
      player.userId,
      token.dayKey,
      getUtcMonthKey(token.dayKey)
    ).catch(() => undefined),
  ]);

  const finalProfile = updatedProfile ?? {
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

  const response: SoloFinishResponse = {
    accepted: true,
    unverified: effectiveFlaggedUnverified,
    timeMs: effectiveTimeMs,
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
    ghostsBeaten: beatenStats.beaten,
    ghostsTotal: beatenStats.total,
    enteredTop5Today:
      token.mode === 'solo-daily' &&
      !effectiveFlaggedUnverified &&
      (isOfficialFirstFinish || improvedToday) &&
      rank !== null &&
      rank <= 5,
    tookRank1Today:
      token.mode === 'solo-daily' &&
      !effectiveFlaggedUnverified &&
      (isOfficialFirstFinish || improvedToday) &&
      rank === 1,
    improvedToday,
    officialBestTimeMs,
    ...(updatedBoard ? { updatedBoard } : {}),
    canShare:
      token.mode === 'solo-daily' &&
      !effectiveFlaggedUnverified &&
      !shareLocked &&
      Boolean(await redis.get(REDIS_KEYS.soloDone(token.dayKey, player.userId))),
    sharedToday: Boolean(shareLocked),
    profile: finalProfile,
  };

  const consumed = await consumeRaceToken(body.raceId, player.userId);
  if (!consumed) {
    return c.json({ error: 'Invalid, expired, or already-used raceId.' }, 409);
  }
  return c.json(response, 200);
  } finally {
    await redis.del(inflightKey).catch(() => undefined);
  }
});

api.post('/queue/join', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in to Reddit to join 1v1 matchmaking.' }, 401);
  }

  const profile = await getProfile(player.userId);
  const body = await c.req.json<{ queue?: QueueType; away?: boolean }>();
  const queue: QueueType = body.queue === 'duel-daily' ? 'duel-daily' : 'ranked';

  const status = await joinMatchmakingQueue(
    {
      userId: player.userId,
      username: player.username,
      snoovatarUrl: player.snoovatarUrl,
      countryCode: profile?.countryCode ?? 'US',
      rating: profile?.rating ?? ELO_CONFIG.startingElo,
      isBot: false,
      recentTimes: profile?.recentTimes ?? [],
    },
    queue,
    { away: Boolean(body.away) }
  );

  return c.json(status, 200);
});

api.get('/queue/status', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const awayParam = c.req.query('away');
  const status = await pollQueueStatus(
    player.userId,
    awayParam !== undefined ? { away: awayParam === '1' } : undefined
  );
  return c.json(status, 200);
});

api.post('/queue/accept-bot', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const match = await acceptOfferedBotMatch(player.userId);
  if (!match) {
    return c.json({ error: 'No bot match offer available yet.' }, 400);
  }
  return c.json({ match }, 200);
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
  const tauntCheck = sanitizeFriendTauntConfig(body.taunts);
  if (!tauntCheck.ok) {
    return c.json({ error: tauntCheck.error }, 400);
  }

  const room = await createFriendRoom(
    {
      userId: player.userId,
      username: player.username,
      snoovatarUrl: player.snoovatarUrl,
      countryCode: profile?.countryCode ?? 'US',
      rating: profile?.rating ?? ELO_CONFIG.startingElo,
      isBot: false,
      recentTimes: profile?.recentTimes ?? [],
    },
    sequenceMode,
    seriesFormat,
    tauntCheck.value
  );

  return c.json(room, 200);
});

api.get('/room/status', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const allowed = await checkRateLimit({
    scope: 'room-status',
    subject: player.userId,
    maxCount: 30,
    windowSec: 60,
  });
  if (!allowed) {
    return c.json({ error: 'Too many room lookups. Please wait a moment.' }, 429);
  }
  const code = c.req.query('code') ?? '';
  const status = await getFriendRoomStatus(code);
  if (
    status.room &&
    status.room.host.userId !== player.userId &&
    (!status.match || !status.match.playerIds.includes(player.userId))
  ) {
    return c.json({ error: 'Forbidden.' }, 403);
  }
  return c.json(status, 200);
});

api.post('/room/join', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in to Reddit to join a Friend Duel.' }, 401);
  }
  const allowed = await checkRateLimit({
    scope: 'room-join',
    subject: player.userId,
    maxCount: 15,
    windowSec: 60,
  });
  if (!allowed) {
    return c.json({ error: 'Too many room join attempts. Please wait a minute.' }, 429);
  }

  const profile = await getProfile(player.userId);
  const body = await c.req.json<{ code?: string }>();
  const res = await joinFriendRoom(
    {
      userId: player.userId,
      username: player.username,
      snoovatarUrl: player.snoovatarUrl,
      countryCode: profile?.countryCode ?? 'US',
      rating: profile?.rating ?? ELO_CONFIG.startingElo,
      isBot: false,
      recentTimes: profile?.recentTimes ?? [],
    },
    typeof body.code === 'string' ? body.code : ''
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
  if (!matchId || !/^(m|fr|rm)_[a-z0-9]+_[a-f0-9]{12}$/i.test(matchId)) {
    return c.json({ error: 'Missing or invalid matchId.' }, 400);
  }
  const match = await fetchSyncedMatchState(matchId, player.userId);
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
    practiceGuideUsed?: boolean;
    inputMode?: RaceInputMode;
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
    practiceGuideUsed: Boolean(body.practiceGuideUsed),
    inputMode: body.inputMode,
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

api.post('/match/ready', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const body = await c.req.json<{ matchId?: string }>();
  if (!body.matchId) {
    return c.json({ error: 'Missing matchId.' }, 400);
  }
  const res = await markMatchPlayerReady(body.matchId, player.userId);
  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json({ match: res.match, serverNow: Date.now() }, 200);
});

api.post('/match/presence', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const body = await c.req.json<{ matchId?: string; hidden?: boolean }>();
  if (!body.matchId) {
    return c.json({ error: 'Missing matchId.' }, 400);
  }
  const res = await setMatchPlayerPresence(body.matchId, player.userId, Boolean(body.hidden));
  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json({ match: res.match, serverNow: Date.now() }, 200);
});

api.post('/match/emote', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const body = await c.req.json<{ matchId?: string; emote?: string }>();
  const validEmotes: MatchEmote[] = ['😂', '🔥', '😤', '👋'];
  if (!body.matchId || !body.emote || !validEmotes.includes(body.emote as MatchEmote)) {
    return c.json({ error: 'Invalid emote payload.' }, 400);
  }
  const res = await relayMatchEmote(body.matchId, player.userId, body.emote as MatchEmote);
  if (!res.ok) {
    return c.json({ error: res.error }, 429);
  }
  return c.json({ ok: true }, 200);
});

api.post('/match/rematch', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const body = await c.req.json<{ matchId?: string }>();
  if (!body.matchId) {
    return c.json({ error: 'Missing matchId.' }, 400);
  }
  const res = await requestMatchRematch(body.matchId, player.userId);
  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json(
    {
      match: res.match,
      rematchMatch: res.rematchMatch,
      serverNow: Date.now(),
    },
    200
  );
});

api.post('/share', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required to post result.' }, 401);
  }

  const body = await c.req.json<ShareRequest>();
  const todayKey = getUtcDayKey();
  // Lock sharing to today's UTC day so client dayKey cannot bypass the 1/day comment limit
  const dayKey = todayKey;
  const ALLOWED_SHARE_KINDS = new Set([
    'solo-daily',
    'duel-daily',
    'twist-daily',
    'troll-daily',
    'cup-daily',
  ] as const);
  const kind =
    typeof body.challengeKind === 'string' &&
    ALLOWED_SHARE_KINDS.has(body.challengeKind as 'solo-daily')
      ? body.challengeKind
      : 'solo-daily';
  const rawNote =
    typeof body.userNote === 'string'
      ? sanitizeUserVisibleText(body.userNote).slice(0, 140)
      : '';

  if (rawNote && !isRedditSafeChallengeText(rawNote)) {
    return c.json({ error: 'Please keep your note Reddit-safe and free of links.' }, 400);
  }

  // Once per user per day comment lock across daily results
  const dailyLockKey = REDIS_KEYS.postResultLock(dayKey, player.userId);
  const existingShare = await redis.get(dailyLockKey);
  if (existingShare) {
    return c.json(
      {
        ok: false,
        alreadyShared: true,
        postedAs: 'USER',
        parentId: null,
        commentText: '',
        error: 'You already posted your daily result today.',
      },
      200
    );
  }

  const [postIdFromDay, postNumber, profile] = await Promise.all([
    redis.get(REDIS_KEYS.dailyPost(dayKey)),
    getOrAssignPostNumber(dayKey, false),
    getProfile(player.userId),
  ]);

  const targetPostId = postIdFromDay ?? context.postId ?? '';
  const daily = await getEffectiveDailyMetadata(dayKey, postNumber);
  let officialTimeMs: number | null = null;
  let rank: number | null = null;
  let challengeLabel = daily.solo.name;

  if (kind === 'solo-daily') {
    const status = await getSoloStatus(player.userId, dayKey);
    if (!status.completed || status.officialTimeMs === null) {
      return c.json({ error: 'Complete today’s Solo Daily before posting.' }, 400);
    }
    officialTimeMs = status.officialTimeMs;
    rank = status.rank;
    challengeLabel = daily.solo.name;
  } else if (kind === 'duel-daily') {
    const status = await getDuelDailyStatus(player.userId, dayKey);
    if (!status.completed || status.officialTimeMs === null) {
      return c.json({ error: 'Complete today’s 1v1 Daily before posting.' }, 400);
    }
    officialTimeMs = status.officialTimeMs;
    rank = status.rank;
    challengeLabel = `${daily.duel.name} 1v1`;
  } else if (kind === 'twist-daily') {
    const status = await getTwistStatus(player.userId, dayKey);
    challengeLabel = `${status.twist.name} Twist`;
    if (!status.completed || status.officialTimeMs === null) {
      return c.json({ error: 'Complete today’s Twist before posting.' }, 400);
    }
    officialTimeMs = status.officialTimeMs;
    rank = status.rank;
  } else if (kind === 'troll-daily') {
    const status = await getTrollStatus(player.userId, dayKey);
    challengeLabel = 'Daily Troll (Gremlin)';
    if (!status.completed || status.officialTimeMs === null) {
      return c.json({ error: 'Complete today’s Daily Troll before posting.' }, 400);
    }
    officialTimeMs = status.officialTimeMs;
    rank = status.rank;
  } else if (kind === 'cup-daily') {
    const cupView = await getCupTournamentView(dayKey, player.userId, Date.now());
    if (!cupView.joined) {
      return c.json({ error: 'Join and play today’s Daily Cup before posting.' }, 400);
    }
    challengeLabel = 'Daily Cup';
    const isChamp = cupView.champion?.userId === player.userId;
    rank = isChamp ? 1 : null;
    officialTimeMs = null;
  }

  // Atomic lock before submitting comment so parallel /api/share calls cannot post duplicates
  const shareInFlightKey = `${dailyLockKey}:inflight`;
  const wonShareLock = await tryAcquireAtomicLock(shareInFlightKey, 30);
  if (!wonShareLock) {
    return c.json(
      {
        ok: false,
        alreadyShared: true,
        postedAs: 'USER',
        parentId: null,
        commentText: '',
        error: 'Your daily result post is already being submitted.',
      },
      200
    );
  }

  let result;
  try {
    const pinnedCommentId =
      !rawNote && targetPostId
        ? await ensurePinnedDailyResultsComment({
            postId: targetPostId,
            dayKey,
            postNumber,
            soloName: daily.solo.name,
            formattedDate: daily.formattedDate,
          }).catch(() => null)
        : null;

    result = await submitDailyShareComment({
      postId: targetPostId,
      pinnedCommentId,
      username: player.username,
      postNumber,
      challengeName: challengeLabel,
      timeMs: officialTimeMs,
      rank,
      streak:
        kind === 'twist-daily'
          ? profile?.twistStreak ?? 0
          : profile?.streak ?? 0,
      allowRunAsUser: Boolean(body.allowRunAsUser),
      userNote: rawNote || undefined,
      sequence: body.sequence,
      keyLog: body.keyLog,
    });

    if (result.postedAs === 'USER') {
      await Promise.all([
        redis.set(dailyLockKey, '1', {
          expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
        }),
        kind === 'solo-daily' || kind === 'duel-daily' || kind === 'twist-daily'
          ? redis.set(REDIS_KEYS.shareLock(dayKey, kind, player.userId), '1', {
              expiration: new Date(Date.now() + BOARD_CONFIG.dailyKeyTtlSec * 1000),
            })
          : Promise.resolve(),
      ]);
    }
  } finally {
    await redis.del(shareInFlightKey).catch(() => undefined);
  }

  return c.json(
    {
      ok: result.postedAs === 'USER',
      alreadyShared: false,
      postedAs: result.postedAs,
      parentId: result.parentId,
      targetType: result.targetType,
      commentText: result.commentText,
      reason: result.reason,
    },
    200
  );
});

api.post('/challenge/suggest', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required to suggest a challenge.' }, 401);
  }
  const dayKey = getUtcDayKey();
  const cooldownOk = await checkRateLimit({
    scope: 'suggest-cd',
    subject: player.userId,
    maxCount: 1,
    windowSec: 60,
  });
  if (!cooldownOk) {
    return c.json({ error: 'Please wait a minute before suggesting another challenge.' }, 429);
  }
  const dailyKey = REDIS_KEYS.suggestDailyCount(dayKey, player.userId);
  const currentDailyCount = Number.parseInt((await redis.get(dailyKey)) ?? '0', 10);
  if (Number.isFinite(currentDailyCount) && currentDailyCount >= 3) {
    return c.json({ error: 'You can suggest up to 3 challenges per day.' }, 429);
  }

  const body = await c.req.json<ChallengeSuggestRequest>();
  const kind = body.kind === 'duel' ? 'duel' : 'solo';
  const validRules: SuggestedChallengeRule[] = ['classic', 'reverse', 'shuffled', 'double', 'triple'];
  const rule = validRules.includes(body.rule) ? body.rule : 'classic';
  const limitSec = Math.max(8, Math.min(90, Math.round(Number(body.limitSec) || 25)));
  const cleanName =
    typeof body.name === 'string' ? sanitizeUserVisibleText(body.name).slice(0, 32) : undefined;

  if (cleanName && !isRedditSafeChallengeText(cleanName)) {
    return c.json({ error: 'Please keep challenge names Reddit-safe and free of links.' }, 400);
  }

  // Strictly target today's daily post (never yesterday's post or an unrelated demo/custom post).
  let postId = await redis.get(REDIS_KEYS.dailyPost(dayKey));
  if (!postId && context.postId) {
    const mappedDay = await redis.get(REDIS_KEYS.postDay(context.postId));
    if (mappedDay === dayKey) {
      postId = context.postId;
    }
  }

  if (!postId) {
    const fallbackCommand = formatChallengeSuggestionComment({
      kind,
      rule,
      limitSec,
      name: cleanName,
    });
    console.warn(
      `[comment-error] flow=suggest user=${player.username} dayKey=${dayKey} contextPostId=${String(context.postId ?? 'none')} reason=missing_daily_post`
    );
    return c.json(
      {
        ok: false,
        postedAs: 'CLIPBOARD',
        parentId: null,
        commentId: null,
        commentText: fallbackCommand,
        reason: 'missing_daily_post',
      },
      200
    );
  }

  const postNumber = await getOrAssignPostNumber(dayKey, false);
  const daily = await getEffectiveDailyMetadata(dayKey, postNumber);
  const pinnedCommentId = await ensurePinnedDailyResultsComment({
    postId,
    dayKey,
    postNumber,
    soloName: daily.solo.name,
    formattedDate: daily.formattedDate,
  }).catch((err) => {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(
      `[comment-error] flow=suggest user=${player.username} postId=${postId} dayKey=${dayKey} reason=ensure_pinned_failed detail=${detail}`
    );
    return null;
  });

  const res = await submitChallengeSuggestionComment({
    postId,
    pinnedCommentId,
    username: player.username,
    kind,
    rule,
    limitSec,
    name: cleanName,
    allowRunAsUser: Boolean(body.allowRunAsUser),
  });

  const posted = res.postedAs === 'USER' || res.postedAs === 'APP';
  if (posted) {
    const nextCount = await redis.incrBy(dailyKey, 1);
    if (nextCount === 1) {
      await redis.expire(dailyKey, 48 * 3600);
    }
  }

  return c.json(
    {
      ok: posted,
      postedAs: res.postedAs,
      parentId: res.parentId,
      commentId: res.commentId,
      commentText: res.commentText,
      reason: res.reason,
    },
    200
  );
});

api.post('/telemetry/audio-error', async (c) => {
  const subject = context.userId ?? 'anon';
  const ok = await checkRateLimit({
    scope: 'audio-err',
    subject,
    maxCount: 15,
    windowSec: 60,
  });
  if (!ok) {
    return c.json({ ok: false }, 200);
  }
  try {
    const body = await c.req.json<{
      category?: string;
      reason?: string;
      file?: string;
      detail?: string;
    }>();
    const clean = (v: unknown, max = 120) =>
      typeof v === 'string' ? v.replace(/[\r\n\t]+/g, ' ').trim().slice(0, max) : '';
    const category = clean(body.category, 64) || 'unknown';
    const reason = clean(body.reason, 80) || 'unknown';
    const file = clean(body.file, 120) || 'none';
    const detail = clean(body.detail, 180);
    console.warn(
      `[audio-error] user=${context.username ?? subject} category=${category} reason=${reason} file=${file}${detail ? ` detail=${detail}` : ''}`
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[audio-error] user=${subject} reason=malformed_payload detail=${msg}`);
  }
  return c.json({ ok: true }, 200);
});

api.get('/cup/state', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  const rawDayKey = c.req.query('dayKey');
  const dayKey = rawDayKey && isValidDayKey(rawDayKey) ? rawDayKey : getUtcDayKey();
  const view = await getCupTournamentView(dayKey, player?.userId ?? null, Date.now());
  c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
  return c.json(view, 200);
});

api.get('/cup/reminder', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ reminded: false, targetDayKey: null, fireAtMs: null, preFireAtMs: null }, 200);
  }
  const status = await getCupReminderStatus(player.userId, Date.now());
  c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
  return c.json(status, 200);
});

api.post('/cup/reminder', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required to set a Daily Cup reminder.' }, 401);
  }
  const body = await c.req.json<{ enabled?: boolean }>().catch(() => ({ enabled: true }));
  const enable = body.enabled !== false;
  try {
    if (enable) {
      const res = await setCupReminder({
        userId: player.userId,
        username: player.username,
        nowMs: Date.now(),
      });
      return c.json({ ok: true, ...res }, 200);
    }
    const res = await cancelCupReminder({
      userId: player.userId,
      username: player.username,
      nowMs: Date.now(),
    });
    return c.json({ ok: true, ...res }, 200);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(
      `[cup-reminder] user=${player.username} result=route_error detail=${detail}`
    );
    return c.json({ error: 'Unable to update Daily Cup reminder right now.' }, 500);
  }
});

api.post('/cup/join', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required to join the Daily Cup.' }, 401);
  }
  const profile = await getProfile(player.userId);
  if (!profile) {
    return c.json({ error: 'Player profile not found.' }, 404);
  }
  const body = await c.req.json<{ dayKey?: string }>().catch(() => ({ dayKey: undefined }));
  const dayKey = body.dayKey && isValidDayKey(body.dayKey) ? body.dayKey : getUtcDayKey();
  const res = await joinTodaysCup(dayKey, profile, Date.now());
  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json(res.view, 200);
});

api.post('/cup/match/start', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required to play Cup match.' }, 401);
  }
  const profile = await getProfile(player.userId);
  if (!profile) {
    return c.json({ error: 'Player profile not found.' }, 404);
  }
  const body = await c.req.json<{ dayKey?: string; matchId?: string }>();
  if (!body.matchId) {
    return c.json({ error: 'Missing matchId.' }, 400);
  }
  const dayKey = body.dayKey && isValidDayKey(body.dayKey) ? body.dayKey : getUtcDayKey();
  const res = await startCupMatchSession(dayKey, body.matchId, profile, Date.now());
  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json(res.session, 200);
});

api.post('/cup/match/finish', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const profile = await getProfile(player.userId);
  if (!profile) {
    return c.json({ error: 'Player profile not found.' }, 404);
  }
  const body = await c.req.json<CupFinishMatchRequest>();
  if (!body.matchId || !Array.isArray(body.rounds)) {
    return c.json({ error: 'Invalid Cup match finish payload.' }, 400);
  }
  const dayKey = isValidDayKey(body.dayKey) ? body.dayKey : getUtcDayKey();
  const res = await submitCupMatchFinish({ ...body, dayKey }, profile, Date.now());
  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json(res.response, 200);
});

api.get('/cup/match/state', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const rawDayKey = c.req.query('dayKey');
  const matchId = c.req.query('matchId');
  if (!matchId) {
    return c.json({ error: 'Missing matchId.' }, 400);
  }
  const dayKey = rawDayKey && isValidDayKey(rawDayKey) ? rawDayKey : getUtcDayKey();
  const res = await syncCupMatchSessionState(dayKey, matchId, player.userId, Date.now());
  if (!res.ok) {
    return c.json({ error: res.error }, 404);
  }
  c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
  return c.json({ session: res.session, serverNow: Date.now() }, 200);
});

api.post('/cup/match/round/start', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const body = await c.req.json<{ dayKey?: string; matchId?: string; round?: number }>();
  if (!body.matchId || typeof body.round !== 'number') {
    return c.json({ error: 'Missing Cup round parameters.' }, 400);
  }
  const dayKey = body.dayKey && isValidDayKey(body.dayKey) ? body.dayKey : getUtcDayKey();
  const res = await startCupRoundCountdown({
    dayKey,
    matchId: body.matchId,
    round: body.round,
    userId: player.userId,
    nowMs: Date.now(),
  });
  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json({ session: res.session, serverNow: Date.now() }, 200);
});

api.post('/cup/match/ready', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const body = await c.req.json<{ dayKey?: string; matchId?: string }>();
  if (!body.matchId) {
    return c.json({ error: 'Missing matchId.' }, 400);
  }
  const dayKey = body.dayKey && isValidDayKey(body.dayKey) ? body.dayKey : getUtcDayKey();
  const res = await markCupMatchReady({
    dayKey,
    matchId: body.matchId,
    userId: player.userId,
    nowMs: Date.now(),
  });
  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json({ session: res.session, serverNow: Date.now() }, 200);
});

api.post('/cup/match/round/finish', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const profile = await getProfile(player.userId);
  if (!profile) {
    return c.json({ error: 'Player profile not found.' }, 404);
  }
  const body = await c.req.json<{
    dayKey?: string;
    matchId?: string;
    round?: number;
    keyLog?: KeyLogEntry[];
    falseStarted?: boolean;
    timedOut?: boolean;
    practiceGuideUsed?: boolean;
  }>();
  if (!body.matchId || typeof body.round !== 'number' || !Array.isArray(body.keyLog)) {
    return c.json({ error: 'Invalid Cup round payload.' }, 400);
  }
  const dayKey = body.dayKey && isValidDayKey(body.dayKey) ? body.dayKey : getUtcDayKey();
  const res = await submitCupRoundFinish({
    dayKey,
    matchId: body.matchId,
    round: body.round,
    keyLog: body.keyLog,
    falseStarted: Boolean(body.falseStarted),
    timedOut: Boolean(body.timedOut),
    practiceGuideUsed: Boolean(body.practiceGuideUsed),
    profile,
    nowMs: Date.now(),
  });
  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json(
    {
      finished: res.finished,
      session: res.session,
      finishResponse: res.finishResponse,
      serverNow: Date.now(),
    },
    200
  );
});

api.post('/cup/match/abandon', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ ok: true }, 200);
  }
  await abandonActiveCupSession(player.userId);
  return c.json({ ok: true }, 200);
});

api.post('/dojo/start', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const allowed = await checkRateLimit({
    scope: 'dojo-start',
    subject: player.userId,
    maxCount: 30,
    windowSec: 600,
  });
  if (!allowed) {
    return c.json({ error: 'Too many Dojo starts. Please wait a moment.' }, 429);
  }
  const body = await c.req.json<{
    botId?: string;
    sequenceMode?: 'classic' | 'reverse' | 'shuffled';
    seriesFormat?: 3 | 5;
  }>();
  if (!body.botId) {
    return c.json({ error: 'Missing botId.' }, 400);
  }
  const seqMode =
    body.sequenceMode === 'reverse' || body.sequenceMode === 'shuffled'
      ? body.sequenceMode
      : 'classic';
  const fmt = body.seriesFormat === 5 ? 5 : 3;
  const session = await startBotDojoSession({
    userId: player.userId,
    botId: body.botId,
    sequenceMode: seqMode,
    seriesFormat: fmt,
    nowMs: Date.now(),
  });
  return c.json({ session, serverNow: Date.now() }, 200);
});

api.get('/dojo/state', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const dojoId = c.req.query('dojoId');
  if (!dojoId) {
    return c.json({ error: 'Missing dojoId.' }, 400);
  }
  const res = await syncBotDojoSession(player.userId, dojoId, Date.now());
  if (!res.ok) {
    return c.json({ error: res.error }, 404);
  }
  c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
  return c.json({ session: res.session, serverNow: Date.now() }, 200);
});

api.post('/dojo/round/start', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const body = await c.req.json<{ dojoId?: string; round?: number }>();
  if (!body.dojoId || typeof body.round !== 'number') {
    return c.json({ error: 'Missing Dojo round parameters.' }, 400);
  }
  const res = await startBotDojoRoundCountdown({
    userId: player.userId,
    dojoId: body.dojoId,
    round: body.round,
    nowMs: Date.now(),
  });
  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json({ session: res.session, serverNow: Date.now() }, 200);
});

api.post('/dojo/ready', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const body = await c.req.json<{ dojoId?: string }>();
  if (!body.dojoId) {
    return c.json({ error: 'Missing dojoId.' }, 400);
  }
  const res = await markBotDojoReady({
    userId: player.userId,
    dojoId: body.dojoId,
    nowMs: Date.now(),
  });
  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json({ session: res.session, serverNow: Date.now() }, 200);
});

api.post('/dojo/round/finish', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }
  const body = await c.req.json<{
    dojoId?: string;
    round?: number;
    keyLog?: KeyLogEntry[];
    falseStarted?: boolean;
    timedOut?: boolean;
  }>();
  if (!body.dojoId || typeof body.round !== 'number' || !Array.isArray(body.keyLog)) {
    return c.json({ error: 'Invalid Dojo round payload.' }, 400);
  }
  const res = await submitBotDojoRoundFinish({
    userId: player.userId,
    dojoId: body.dojoId,
    round: body.round,
    keyLog: body.keyLog,
    falseStarted: Boolean(body.falseStarted),
    timedOut: Boolean(body.timedOut),
    nowMs: Date.now(),
  });
  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json(
    {
      finished: res.finished,
      session: res.session,
      summary: res.summary,
      serverNow: Date.now(),
    },
    200
  );
});

api.post('/dojo/abandon', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ ok: true }, 200);
  }
  await abandonBotDojoSession(player.userId);
  return c.json({ ok: true }, 200);
});

api.get('/cup/watch', async (c) => {
  const rawDayKey = c.req.query('dayKey');
  const matchId = c.req.query('matchId');
  if (!matchId) {
    return c.json({ error: 'Missing matchId.' }, 400);
  }
  const dayKey = rawDayKey && isValidDayKey(rawDayKey) ? rawDayKey : getUtcDayKey();
  const res = await getCupMatchWatchData(dayKey, matchId, Date.now());
  if (!res.ok) {
    return c.json({ error: res.error }, 404);
  }
  c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
  return c.json({ ...res, serverNow: Date.now() }, 200);
});

api.post('/twist/start', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in to Reddit to play Daily Twist.' }, 401);
  }
  const rateOk = await checkRateLimit({
    scope: 'twist-start',
    subject: player.userId,
    maxCount: 30,
    windowSec: 600,
  });
  if (!rateOk) {
    return c.json({ error: 'Too many starts. Please wait a few minutes.' }, 429);
  }

  // Always derive dayKey server-side so past-day FINAL boards are immutable and streaks can't be farmed
  const dayKey = getUtcDayKey();
  const postNumber = await getOrAssignPostNumber(dayKey, false);
  const lockedSchedule = await getOrLockDailySchedule(dayKey);
  const twist = getTwistSpecByRuleId(lockedSchedule.twistRuleId);
  const boss = pickBossForDay(dayKey);
  const bossTargetMs = await getTwistBossTargetForDay(dayKey);
  const sequence = getTwistSequence(twist.id, dayKey);
  const bossGhost = buildTwistBossGhost({
    dayKey,
    twist,
    boss,
    targetMs: bossTargetMs,
  });
  const existingDone = await redis.get(REDIS_KEYS.twistDone(dayKey, player.userId));
  const nowMs = Date.now();

  const token = await issueTwistRaceToken({
    userId: player.userId,
    dayKey,
    twistId: twist.id,
    bossId: boss.id,
    bossTargetMs,
    sequence,
    limitMs: twist.limitMs,
    issuedAtMs: nowMs,
    isPractice: Boolean(existingDone),
  });

  const payload: TwistStartResponse = {
    raceId: token.raceId,
    ruleId: twist.ruleId,
    explainerClipId: twist.explainerClipId,
    dayKey,
    postNumber,
    twist,
    boss,
    bossTargetMs,
    bossGhost,
    sequence,
    limitMs: twist.limitMs,
    isPractice: token.isPractice,
  };

  return c.json(payload, 200);
});

api.post('/twist/finish', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) {
    return c.json({ error: 'Log in required.' }, 401);
  }

  const body = await c.req.json<TwistFinishRequest>();
  if (!body.raceId || typeof body.raceId !== 'string') {
    return c.json({ error: 'Missing raceId.' }, 400);
  }

  if (!/^twist_[a-z0-9]+_[a-f0-9]{12}$/i.test(body.raceId)) {
    return c.json({ error: 'Invalid, expired, or already-used raceId.' }, 409);
  }
  const twistKey = REDIS_KEYS.twistRace(body.raceId);
  const twistInflightKey = `${twistKey}:inflight`;
  if (!(await tryAcquireAtomicLock(twistInflightKey, 15))) {
    return c.json({ error: 'Submission already in progress. Please wait.' }, 409);
  }

  try {
  const token = await peekUnusedRaceTokenByKey<StoredTwistToken>(twistKey, player.userId);
  if (!token) {
    return c.json({ error: 'Invalid, expired, or already-used raceId.' }, 409);
  }
  const nowMs = Date.now();
  const twist = getTwistSpecById(token.twistId);
  const boss = DAILY_BOSSES.find((b) => b.id === token.bossId) ?? pickBossForDay(token.dayKey);
  const keyLog: KeyLogEntry[] = Array.isArray(body.keyLog) ? body.keyLog : [];

  const sdEval = evaluateTwistKeyLog({
    twist,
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
    clickOnly: Boolean(twist.clickOnly || twist.mirrored),
    inputMode: body.inputMode,
    maxKeyTimestampMs: token.limitMs + 2_000,
  });

  if (!validation.valid) {
    return c.json(
      { error: `Validation rejected: ${validation.reason}`, reason: validation.reason },
      400
    );
  }

  const completed = !sdEval.suddenDeathDied && validation.completed;
  const finalTimeMs = completed ? validation.timeMs : null;
  const passed =
    completed &&
    finalTimeMs !== null &&
    finalTimeMs <= token.limitMs &&
    !validation.flaggedUnverified;
  const deadAtLetter = sdEval.suddenDeathDied
    ? sdEval.deadAtLetter ??
      body.deadAtLetter ??
      token.sequence[validation.reachedIndex] ??
      null
    : null;
  const beatBoss =
    !validation.flaggedUnverified &&
    didBeatDailyBoss({
      completed,
      passed,
      timeMs: finalTimeMs,
      bossTargetMs: token.bossTargetMs,
    });

  const practiceGuideUsed = Boolean(body.practiceGuideUsed);
  if (practiceGuideUsed) {
    const existingProfile = (await getProfile(player.userId, nowMs)) ?? {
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
    const totalPlayers = await redis.zCard(REDIS_KEYS.lbTwist(token.dayKey));
    const unscoredResponse: TwistFinishResponse = {
      accepted: true,
      timeMs: finalTimeMs,
      completed,
      passed,
      beatBoss: false,
      deadAtLetter,
      bossTargetMs: token.bossTargetMs,
      boss,
      twist,
      limitMs: token.limitMs,
      reachedIndex: sdEval.suddenDeathDied ? sdEval.reachedIndex : validation.reachedIndex,
      totalLetters: token.sequence.length,
      accuracyPct: validation.accuracyPct,
      isOfficialFirstFinish: false,
      isPractice: true,
      rank: null,
      totalPlayers,
      twistStreak: existingProfile.twistStreak ?? 0,
      bestTwistStreak: existingProfile.bestTwistStreak ?? 0,
      beatenByCount: 0,
      profile: existingProfile,
    };
    await consumeTwistRaceToken(body.raceId, player.userId);
    return c.json(unscoredResponse, 200);
  }

  await markPlayerRacedToday(token.dayKey, player.userId);

  const rec = await recordTwistDailyFinish({
    userId: player.userId,
    dayKey: token.dayKey,
    yesterdayKey: getYesterdayDayKey(token.dayKey),
    timeMs: finalTimeMs,
    passed,
    beatBoss,
    deadAtLetter,
    bossBadgeLabel: `${twist.name} vs ${boss.name} (${token.dayKey})`,
    nowMs,
  });

  if (passed && finalTimeMs !== null) {
    await recordProfileModePb({
      userId: player.userId,
      key: `twist:${twist.id}`,
      label: `Twist · ${twist.name}`,
      timeMs: finalTimeMs,
      dayKey: token.dayKey,
    });
    const twistOffsets = extractOffsetsFromKeyLog(keyLog);
    if (twistOffsets.length > 0) {
      await saveUserRulePbGhostIfFaster({
        userId: player.userId,
        username: player.username,
        snoovatarUrl: player.snoovatarUrl,
        ruleId: twist.ruleId,
        timeMs: finalTimeMs,
        offsetsMs: twistOffsets,
        nowMs,
      }).catch(() => undefined);
    }
    if (!validation.flaggedUnverified && (rec.rank === null || rec.rank <= 3)) {
      await syncPinnedResultsAfterDailyFinish({
        dayKey: token.dayKey,
        postIdFallback: context.postId,
      });
    }
  }
  if (beatBoss && !validation.flaggedUnverified) {
    await incrementHumanWinsBoards(player.userId, token.dayKey, token.dayKey.slice(0, 7)).catch(
      () => undefined
    );
  }
  await appendProfileRecentMatch(player.userId, {
    id: token.raceId,
    mode: 'twist',
    ruleName: twist.name,
    result: beatBoss ? 'win' : 'loss',
    timeMs: finalTimeMs,
    opponent: boss.name,
    dayKey: token.dayKey,
    atMs: nowMs,
  });

  const updatedProfile = (await getProfile(player.userId, nowMs)) ?? {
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

  const response: TwistFinishResponse = {
    accepted: true,
    timeMs: finalTimeMs,
    completed,
    passed,
    beatBoss,
    deadAtLetter,
    bossTargetMs: token.bossTargetMs,
    boss,
    twist,
    limitMs: token.limitMs,
    reachedIndex: sdEval.suddenDeathDied ? sdEval.reachedIndex : validation.reachedIndex,
    totalLetters: token.sequence.length,
    accuracyPct: validation.accuracyPct,
    isOfficialFirstFinish: rec.isOfficialFirstFinish,
    isPractice: token.isPractice && !rec.isOfficialFirstFinish,
    rank: rec.rank,
    totalPlayers: rec.totalPlayers,
    twistStreak: rec.twistStreak,
    bestTwistStreak: rec.bestTwistStreak,
    beatenByCount: rec.beatenByCount,
    profile: updatedProfile,
  };

  const consumed = await consumeTwistRaceToken(body.raceId, player.userId);
  if (!consumed) {
    return c.json({ error: 'Invalid, expired, or already-used raceId.' }, 409);
  }
  return c.json(response, 200);
  } finally {
    await redis.del(twistInflightKey).catch(() => undefined);
  }
});
