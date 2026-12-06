import { Hono } from 'hono';
import { context, media, realtime, redis } from '@devvit/web/server';
import { getUtcDayKey, getYesterdayDayKey } from '../../shared/calendar';
import { ELO_CONFIG, getUserRealtimeChannel } from '../../shared/config';
import {
  buildCustomChallengeView,
  CUSTOM_CHALLENGE_RULES,
  evaluateCustomChallengeKeyLog,
  getCustomChallengeRule,
  getCustomChallengeSequence,
  validateCustomChallengeDescription,
  validateCustomChallengeTitle,
  validateCustomLetters,
  validateCustomPlayerLimit,
  validateCustomTimeLimitSec,
  validateCustomTimeOpen,
} from '../../shared/customChallenge';
import { ALPHABET } from '../../shared/sequences';
import { isValidFeatureExplainerId } from '../../shared/featureExplainers';
import { sanitizeFriendTauntConfig } from '../../shared/taunts';
import {
  GREMLIN_LINES,
  TROLL_LIMIT_MS,
  buildGremlinGhost,
  getDailyTrollPranks,
  getTrollWeekdayDifficulty,
  isTrollKeyboardDay,
  validateTrollKeyLog,
} from '../../shared/troll';
import { validateKeyLog } from '../../shared/validation';
import type {
  CustomChallengeDurationUnit,
  CustomChallengeMode,
  CustomChallengeRuleId,
  FriendTauntConfig,
  KeyLogEntry,
  PlayerProfile,
  RaceInputMode,
  SequenceMode,
  TrollFinishRequest,
  TrollFinishResponse,
  TrollStartResponse,
} from '../../shared/types';
import {
  closeCustomChallenge,
  consumeCustomChallengeRaceToken,
  createCustomChallenge,
  decideCustomChallengeParticipant,
  editCustomChallenge,
  getCustomChallenge,
  getCustomChallengeByJoinCode,
  getCustomChallengeView,
  getMyChallenges,
  getRemainingCustomChallengeQuota,
  issueCustomChallengeRaceToken,
  joinOrRequestCustomChallenge,
  recordCustomChallengerFinishWithMeta,
  recordHostCustomFinishWithMeta,
  saveCustomChallenge,
  startLiveCustomChallenge,
  type StoredCustomRaceToken,
} from '../core/customChallengeStore';
import {
  createFriendRoom,
  getOrBuildFriendOfflineGhost,
  saveFriendRoomGhost,
} from '../core/matchmaking';
import {
  ensureCustomChallengePost,
  getOrAssignPostNumber,
  syncCustomChallengeRedditPost,
} from '../core/post';
import {
  resolveCurrentRedditPlayer,
  submitCustomChallengeLeadAlertComment,
} from '../core/redditHelpers';
import {
  REDIS_KEYS,
  type StoredTrollToken,
  appendProfileRecentMatch,
  checkRateLimit,
  consumeTrollRaceToken,
  getOrCreateProfile,
  getProfile,
  getTrollGremlinTargetForDay,
  getUserRulePbGhosts,
  incrementHumanWinsBoards,
  issueTrollRaceToken,
  markPlayerRacedToday,
  markVoiceExplainerSeen,
  markVoiceFeatureExplainerSeen,
  markVoiceWelcomeSeen,
  peekUnusedRaceTokenByKey,
  recordProfileModePb,
  recordTrollDailyFinish,
  tryAcquireAtomicLock,
} from '../core/redisStore';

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

// ---------- Personal-Best Ghosts per Rule (v0.0.17) ----------

v14Routes.get('/pb-ghosts', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ ghosts: {} }, 200);

  const rawRuleIds = c.req.query('ruleIds');
  const ruleIds = rawRuleIds
    ? rawRuleIds
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : CUSTOM_CHALLENGE_RULES.map((r) => r.canonicalRuleId);

  const ghosts = await getUserRulePbGhosts(player.userId, ruleIds);
  c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
  return c.json({ ghosts }, 200);
});

// ---------- Share Image Hosted Upload Fallback (Section 10) ----------

v14Routes.post('/share-image/upload', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ ok: false, reason: 'Log in required.' }, 401);

  const allowed = await checkRateLimit({
    scope: 'share-image-upload',
    subject: player.userId,
    maxCount: 15,
    windowSec: 60,
  });
  if (!allowed) {
    return c.json({ ok: false, reason: 'Too many image uploads — wait a minute.' }, 429);
  }

  const body = await c.req
    .json<{ resultKey?: string; dataUrl?: string }>()
    .catch(() => ({ resultKey: undefined, dataUrl: undefined }));

  const resultKey = (body.resultKey ?? '').replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 80);
  const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl : '';
  if (!resultKey || !dataUrl.startsWith('data:image/png;base64,')) {
    return c.json({ ok: false, reason: 'Invalid PNG share image payload.' }, 400);
  }
  if (dataUrl.length > 3_500_000) {
    return c.json({ ok: false, reason: 'Share image exceeds upload size limit.' }, 413);
  }

  const cacheKey = REDIS_KEYS.shareImageUrl(`${player.userId}:${resultKey}`);
  const cachedUrl = await redis.get(cacheKey);
  if (cachedUrl) {
    return c.json({ ok: true, mediaUrl: cachedUrl, cached: true }, 200);
  }

  try {
    const uploaded = await media.upload({
      url: dataUrl,
      type: 'image',
    });
    const mediaUrl = uploaded?.mediaUrl;
    if (!mediaUrl) {
      return c.json({ ok: false, reason: 'Hosted image upload returned no URL.' }, 200);
    }
    await redis.set(cacheKey, mediaUrl, {
      expiration: new Date(Date.now() + 7 * 86400 * 1000),
    });
    return c.json({ ok: true, mediaUrl, cached: false }, 200);
  } catch (err) {
    console.warn('[share-image] Devvit media.upload unavailable; using long-press preview fallback:', err);
    return c.json(
      { ok: false, reason: 'Hosted image upload is not available in this Reddit runtime.' },
      200
    );
  }
});

// ---------- Friend Room Ghost Fallback ----------

v14Routes.post('/room/ghost', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required.' }, 401);

  const allowed = await checkRateLimit({
    scope: 'room-ghost',
    subject: player.userId,
    maxCount: 20,
    windowSec: 60,
  });
  if (!allowed) return c.json({ error: 'Too many requests. Please wait a minute.' }, 429);

  const body = await c.req.json<{
    code?: string;
    timeMs?: number;
    keyLog?: KeyLogEntry[];
    letterCount?: number;
    practiceGuideUsed?: boolean;
  }>();
  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
  if (!code || !Array.isArray(body.keyLog)) {
    return c.json({ error: 'Invalid friend ghost payload.' }, 400);
  }

  const res = await saveFriendRoomGhost({
    code,
    userId: player.userId,
    username: player.username,
    snoovatarUrl: player.snoovatarUrl,
    timeMs: body.timeMs,
    keyLog: body.keyLog,
    letterCount: body.letterCount,
    practiceGuideUsed: Boolean(body.practiceGuideUsed),
  });

  if (!res.ok) return c.json({ error: res.error }, 400);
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
  const rateOk = await checkRateLimit({
    scope: 'troll-start',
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
    ruleId: 'troll:gremlin',
    explainerClipId: 'explain_troll_daily',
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

  if (!/^troll_[a-z0-9]+_[a-f0-9]{12}$/i.test(body.raceId)) {
    return c.json({ error: 'Invalid, expired, or already-used raceId.' }, 409);
  }
  const trollKey = REDIS_KEYS.trollRace(body.raceId);
  const trollInflightKey = `${trollKey}:inflight`;
  if (!(await tryAcquireAtomicLock(trollInflightKey, 15))) {
    return c.json({ error: 'Submission already in progress. Please wait.' }, 409);
  }

  try {
  const token = await peekUnusedRaceTokenByKey<StoredTrollToken>(trollKey, player.userId);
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
  const passed = Boolean(
    completed &&
      totalTimeMs !== null &&
      totalTimeMs <= token.limitMs &&
      !validation.flaggedUnverified
  );
  const beatGremlin = Boolean(
    passed && totalTimeMs !== null && totalTimeMs <= token.gremlinTargetMs
  );

  if (body.practiceGuideUsed) {
    const existingProfile =
      (await getProfile(player.userId, nowMs)) ?? buildFallbackProfile(player, nowMs);
    const detourPrank = token.pranks.find((p) => p.kind === 'detour');
    const totalLetters = token.sequence.length + (detourPrank ? 1 : 0);
    const pranksSurvived = token.pranks
      .filter((p) => p.triggerIndex < validation.reachedIndex || completed)
      .map((p) => p.label);
    const totalPlayers = await redis.zCard(REDIS_KEYS.lbTroll(token.dayKey));
    const unscoredResponse: TrollFinishResponse = {
      accepted: true,
      timeMs: totalTimeMs,
      rawTypingMs: validation.rawTypingMs,
      penaltyMs: validation.penaltyMs,
      completed,
      passed,
      beatGremlin: false,
      badgeNewlyUnlocked: false,
      gremlinTargetMs: token.gremlinTargetMs,
      limitMs: token.limitMs,
      reachedIndex: validation.reachedIndex,
      totalLetters,
      accuracyPct: validation.accuracyPct,
      isOfficialFirstFinish: false,
      isPractice: true,
      rank: null,
      totalPlayers,
      trollStreak: existingProfile.trollStreak ?? 0,
      bestTrollStreak: existingProfile.bestTrollStreak ?? 0,
      beatenByCount: 0,
      gremlinLine: beatGremlin ? GREMLIN_LINES.win : GREMLIN_LINES.lose,
      pranksSurvived,
      profile: existingProfile,
    };
    await consumeTrollRaceToken(body.raceId, player.userId);
    return c.json(unscoredResponse, 200);
  }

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
  if (beatGremlin && !validation.flaggedUnverified) {
    await incrementHumanWinsBoards(player.userId, token.dayKey, token.dayKey.slice(0, 7)).catch(
      () => undefined
    );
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

  const updatedProfile =
    (await getProfile(player.userId, nowMs)) ?? buildFallbackProfile(player, nowMs);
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

  const consumed = await consumeTrollRaceToken(body.raceId, player.userId);
  if (!consumed) {
    return c.json({ error: 'Invalid, expired, or already-used raceId.' }, 409);
  }
  return c.json(response, 200);
  } finally {
    await redis.del(trollInflightKey).catch(() => undefined);
  }
});

// ---------- Custom Challenges ("Challenge anyone") ----------

v14Routes.get('/custom/quota', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required.' }, 401);
  const remaining = await getRemainingCustomChallengeQuota(player.userId, getUtcDayKey());
  return c.json({ remainingDailyQuota: remaining }, 200);
});

v14Routes.get('/custom/get', async (c) => {
  const id = c.req.query('id');
  if (!id || !/^cc_[a-z0-9_]{6,48}$/i.test(id)) {
    return c.json({ error: 'Invalid challenge id.' }, 400);
  }
  const player = await resolveCurrentRedditPlayer();
  const view = await getCustomChallengeView({
    id,
    viewerUserId: player?.userId ?? null,
    dayKey: getUtcDayKey(),
  });
  if (!view) return c.json({ error: 'Custom challenge not found.' }, 404);
  return c.json({ view }, 200);
});

v14Routes.get('/custom/by-code', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  const allowed = await checkRateLimit({
    scope: 'custom-code',
    subject: player?.userId ?? 'anon',
    maxCount: 15,
    windowSec: 60,
  });
  if (!allowed) {
    return c.json({ error: 'Too many code lookups. Please wait a minute and try again.' }, 429);
  }
  const code = c.req.query('code');
  if (!code) return c.json({ error: 'Enter a 6-character challenge code.' }, 400);
  const challenge = await getCustomChallengeByJoinCode(code);
  if (!challenge) {
    return c.json({ error: 'No challenge found for that code.' }, 404);
  }
  const view = await getCustomChallengeView({
    id: challenge.id,
    viewerUserId: player?.userId ?? null,
    dayKey: getUtcDayKey(),
  });
  if (!view) return c.json({ error: 'Custom challenge not found.' }, 404);
  return c.json({ view }, 200);
});

v14Routes.get('/custom/my', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required.' }, 401);
  const payload = await getMyChallenges(player.userId, Date.now(), {
    subredditName: context.subredditName,
    username: player.username,
  });
  return c.json(payload, 200);
});

v14Routes.post('/custom/create', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required to create a challenge.' }, 401);

  const body = await c.req.json<{
    mode?: CustomChallengeMode;
    ruleId?: CustomChallengeRuleId;
    customTitle?: string | null;
    customDescription?: string | null;
    limitSec?: number | string | null;
    customLetters?: string | string[] | null;
    playerLimit?: number | string | null;
    playerNoLimit?: boolean;
    durationValue?: number | string | null;
    durationUnit?: CustomChallengeDurationUnit;
    durationNoLimit?: boolean;
    durationHours?: number;
    approveJoiners?: boolean;
    usePbGhost?: boolean;
    skipGhost?: boolean;
    allowRunAsUser?: boolean;
    taunts?: FriendTauntConfig;
  }>();

  const mode: CustomChallengeMode = body.mode === 'live' ? 'live' : 'ghost';
  const rule = getCustomChallengeRule(body.ruleId ?? 'classic');

  const titleRes = validateCustomChallengeTitle(body.customTitle);
  if (!titleRes.ok) return c.json({ error: titleRes.error }, 400);

  const descRes = validateCustomChallengeDescription(body.customDescription);
  if (!descRes.ok) return c.json({ error: descRes.error }, 400);

  const limitSecRes = validateCustomTimeLimitSec(body.limitSec, rule.limitMs);
  if (!limitSecRes.ok) return c.json({ error: limitSecRes.error }, 400);

  const lettersRes = validateCustomLetters(body.customLetters, getCustomChallengeSequence(rule.id));
  if (!lettersRes.ok) return c.json({ error: lettersRes.error }, 400);

  const noPlayerLimit = body.playerNoLimit ?? body.playerLimit === null;
  const limitRes = validateCustomPlayerLimit(body.playerLimit, noPlayerLimit);
  if (!limitRes.ok) {
    return c.json({ error: limitRes.error }, 400);
  }

  const unit: CustomChallengeDurationUnit =
    body.durationUnit === 'minutes' || body.durationUnit === 'days' ? body.durationUnit : 'hours';
  const rawDurVal =
    body.durationValue !== undefined ? body.durationValue : (body.durationHours ?? 24);
  const noTimeLimit = Boolean(body.durationNoLimit || rawDurVal === null);
  const timeRes = validateCustomTimeOpen(rawDurVal, unit, noTimeLimit);
  if (!timeRes.ok) {
    return c.json({ error: timeRes.error }, 400);
  }

  const tauntRes = sanitizeFriendTauntConfig(body.taunts);
  if (!tauntRes.ok) {
    return c.json({ error: tauntRes.error }, 400);
  }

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
    mode,
    ruleId: rule.id,
    customTitle: titleRes.value,
    customDescription: descRes.value,
    limitMs: limitSecRes.value,
    sequence: lettersRes.value,
    playerLimit: limitRes.value,
    durationMs: timeRes.value.durationMs,
    durationLabel: timeRes.value.label,
    approveJoiners,
    usePbGhost: Boolean(body.usePbGhost),
    skipGhost: mode === 'live' && Boolean(body.skipGhost),
    taunts: tauntRes.value,
  });

  if (!created.ok) {
    return c.json({ error: created.error }, 429);
  }

  // Every challenge that opens right away immediately gets its own dedicated Reddit post
  // so Copy Link and Share always point to reddit.com/r/<subName>/comments/<challengePostId>/
  if (created.challenge.status === 'open') {
    await ensureCustomChallengePost({
      challenge: created.challenge,
      allowRunAsUser: Boolean(body.allowRunAsUser),
    });
  }

  const view = buildCustomChallengeView({
    challenge: created.challenge,
    viewerUserId: player.userId,
    remainingDailyQuota: created.remainingDailyQuota,
  });
  return c.json({ view, challengeId: created.challenge.id }, 200);
});

v14Routes.post('/custom/edit', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required to edit a challenge.' }, 401);

  const body = await c.req.json<{
    challengeId?: string;
    customTitle?: string | null;
    customDescription?: string | null;
    mode?: CustomChallengeMode;
    ruleId?: CustomChallengeRuleId;
    limitSec?: number | string | null;
    customLetters?: string | string[] | null;
    playerLimit?: number | string | null;
    playerNoLimit?: boolean;
    durationValue?: number | string | null;
    durationUnit?: CustomChallengeDurationUnit;
    durationNoLimit?: boolean;
    updateDuration?: boolean;
    approveJoiners?: boolean;
    taunts?: FriendTauntConfig;
    confirmBoardReset?: boolean;
  }>();

  if (!body.challengeId) {
    return c.json({ error: 'Missing challengeId.' }, 400);
  }

  const existing = await getCustomChallenge(body.challengeId);
  if (!existing) return c.json({ error: 'Challenge not found.' }, 404);
  if (existing.hostUserId !== player.userId) {
    return c.json({ error: 'Only the host can edit this challenge.' }, 403);
  }

  const mode: CustomChallengeMode = body.mode === 'live' ? 'live' : 'ghost';
  const rule = getCustomChallengeRule(body.ruleId ?? existing.ruleId);

  const titleRes = validateCustomChallengeTitle(body.customTitle);
  if (!titleRes.ok) return c.json({ error: titleRes.error }, 400);

  const descRes = validateCustomChallengeDescription(body.customDescription);
  if (!descRes.ok) return c.json({ error: descRes.error }, 400);

  const limitSecRes = validateCustomTimeLimitSec(body.limitSec, rule.limitMs);
  if (!limitSecRes.ok) return c.json({ error: limitSecRes.error }, 400);

  const fallbackSeq =
    rule.id === existing.ruleId ? existing.sequence : getCustomChallengeSequence(rule.id);
  const lettersRes = validateCustomLetters(body.customLetters, fallbackSeq);
  if (!lettersRes.ok) return c.json({ error: lettersRes.error }, 400);

  const noPlayerLimit = body.playerNoLimit ?? body.playerLimit === null;
  const limitRes = validateCustomPlayerLimit(body.playerLimit, noPlayerLimit);
  if (!limitRes.ok) return c.json({ error: limitRes.error }, 400);

  const unit: CustomChallengeDurationUnit =
    body.durationUnit === 'minutes' || body.durationUnit === 'days' ? body.durationUnit : 'hours';
  const rawDurVal = body.durationValue !== undefined ? body.durationValue : 24;
  const noTimeLimit = Boolean(body.durationNoLimit || rawDurVal === null);
  const timeRes = validateCustomTimeOpen(rawDurVal, unit, noTimeLimit);
  if (!timeRes.ok) return c.json({ error: timeRes.error }, 400);

  const tauntRes = sanitizeFriendTauntConfig(body.taunts);
  if (!tauntRes.ok) return c.json({ error: tauntRes.error }, 400);

  const edited = await editCustomChallenge({
    challengeId: existing.id,
    editorUserId: player.userId,
    customTitle: titleRes.value,
    customDescription: descRes.value,
    mode,
    ruleId: rule.id,
    limitMs: limitSecRes.value,
    sequence: lettersRes.value,
    playerLimit: limitRes.value,
    durationMs: timeRes.value.durationMs,
    durationLabel: timeRes.value.label,
    updateDuration: body.updateDuration !== false,
    approveJoiners: Boolean(body.approveJoiners),
    taunts: tauntRes.value,
    confirmBoardReset: Boolean(body.confirmBoardReset),
  });

  if (!edited.ok) {
    return c.json(
      {
        error: edited.error,
        requiresConfirmReset: edited.requiresConfirmReset,
        affectedPlayersCount: edited.affectedPlayersCount,
      },
      edited.status
    );
  }

  const syncRes = await syncCustomChallengeRedditPost(edited.challenge);
  const view = await getCustomChallengeView({
    id: edited.challenge.id,
    viewerUserId: player.userId,
    dayKey: getUtcDayKey(),
  });

  return c.json(
    {
      view,
      challengeId: edited.challenge.id,
      boardReset: edited.boardReset,
      needsHostSetupRun: edited.needsHostSetupRun,
      reopened: edited.reopened,
      postSync: syncRes,
    },
    200
  );
});

v14Routes.post('/custom/close', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required.' }, 401);
  const body = await c.req.json<{ challengeId?: string }>();
  if (!body.challengeId) return c.json({ error: 'Missing challengeId.' }, 400);

  const res = await closeCustomChallenge({
    challengeId: body.challengeId,
    hostUserId: player.userId,
  });
  if (!res.ok) return c.json({ error: res.error }, 400);

  const view = await getCustomChallengeView({
    id: res.challenge.id,
    viewerUserId: player.userId,
    dayKey: getUtcDayKey(),
  });
  return c.json({ view }, 200);
});

v14Routes.post('/custom/live-start', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ error: 'Log in required.' }, 401);
  const body = await c.req.json<{ challengeId?: string }>();
  if (!body.challengeId) return c.json({ error: 'Missing challengeId.' }, 400);

  const res = await startLiveCustomChallenge({
    challengeId: body.challengeId,
    hostUserId: player.userId,
  });
  if (!res.ok) return c.json({ error: res.error }, 400);

  const view = await getCustomChallengeView({
    id: res.challenge.id,
    viewerUserId: player.userId,
    dayKey: getUtcDayKey(),
  });
  return c.json({ view }, 200);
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
  if (isHostSetup) {
    if (challenge.status !== 'awaiting-host') {
      return c.json({ error: 'Host setup run is only allowed while awaiting host setup.' }, 400);
    }
  } else {
    if (challenge.status === 'awaiting-host') {
      return c.json({ error: 'Host must finish first to set the target time.' }, 400);
    }
    if (
      (challenge.expiresAt !== null && nowMs >= challenge.expiresAt) ||
      challenge.status === 'closed'
    ) {
      return c.json({ error: 'This challenge is closed or expired.' }, 400);
    }
    if (challenge.mode === 'live' && challenge.status !== 'live-racing') {
      return c.json({ error: 'Waiting for the host to start the Live race.' }, 400);
    }
    const isHost = player.userId === challenge.hostUserId;
    const p = Object.prototype.hasOwnProperty.call(challenge.participants, player.userId)
      ? challenge.participants[player.userId]
      : undefined;
    if (!isHost && (!p || p.status !== 'approved')) {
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
      mode: challenge.mode,
      ruleId: challenge.ruleId,
      canonicalRuleId: challenge.canonicalRuleId,
      explainerClipId: challenge.explainerClipId,
      ruleLabel: challenge.ruleLabel,
      ruleDescription: challenge.ruleDescription,
      sequence: challenge.sequence,
      limitMs: challenge.limitMs,
      clickOnly: challenge.clickOnly,
      suddenDeath: challenge.suddenDeath,
      blackoutImmediate: challenge.blackoutImmediate,
      mirrored: challenge.mirrored,
      hostUsername: challenge.hostUsername,
      hostTimeMs: challenge.hostTimeMs,
      hostGhost: challenge.hostGhost,
      taunts: challenge.taunts,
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
    practiceGuideUsed?: boolean;
    inputMode?: RaceInputMode;
  }>();

  if (body.practiceGuideUsed) {
    return c.json({ error: 'Turn off the keyboard guide to record a challenge run.' }, 400);
  }
  if (!body.raceId || typeof body.raceId !== 'string') {
    return c.json({ error: 'Missing raceId.' }, 400);
  }
  if (!/^ccrace_[a-z0-9]+_[a-f0-9]{12}$/i.test(body.raceId)) {
    return c.json({ error: 'Invalid or used custom challenge raceId.' }, 409);
  }
  const customKey = REDIS_KEYS.customRace(body.raceId);
  const customInflightKey = `${customKey}:inflight`;
  if (!(await tryAcquireAtomicLock(customInflightKey, 15))) {
    return c.json({ error: 'Submission already in progress. Please wait.' }, 409);
  }

  try {
  const token = await peekUnusedRaceTokenByKey<StoredCustomRaceToken>(customKey, player.userId);
  if (!token) return c.json({ error: 'Invalid or used custom challenge raceId.' }, 409);

  const challenge = await getCustomChallenge(token.challengeId);
  if (!challenge) return c.json({ error: 'Challenge not found.' }, 404);

  const nowMs = Date.now();
  if (
    !token.isHostSetup &&
    (challenge.status === 'closed' ||
      challenge.status === 'awaiting-host' ||
      (challenge.expiresAt !== null && nowMs >= challenge.expiresAt))
  ) {
    return c.json({ error: 'This challenge is closed or awaiting updated host setup.' }, 400);
  }
  // Reject stale race tokens issued before a rules-change board reset or rule/sequence edit
  if (
    (challenge.rulesChangedResetAt && token.issuedAtMs < challenge.rulesChangedResetAt) ||
    token.ruleId !== challenge.ruleId ||
    token.sequence.join('') !== challenge.sequence.join('')
  ) {
    return c.json({ error: 'Challenge rules changed — please start a fresh run.' }, 409);
  }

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
    clickOnly: Boolean(rule.clickOnly || rule.mirrored || challenge.clickOnly || challenge.mirrored),
    inputMode: body.inputMode,
    maxKeyTimestampMs: token.limitMs + 2_000,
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

  const isHostPlayer = player.userId === challenge.hostUserId;
  const isHostReplay = Boolean(!token.isHostSetup && isHostPlayer);
  let hostReclaimedCrown = false;
  let tookLead = false;

  if (token.isHostSetup || isHostReplay) {
    if (passed && timeMs !== null) {
      const hostRes = await recordHostCustomFinishWithMeta({
        challengeId: challenge.id,
        hostProfile: prof,
        timeMs,
        accuracyPct: validation.accuracyPct,
        keyLog,
        dayKey: getUtcDayKey(nowMs),
        nowMs,
      });
      hostReclaimedCrown = hostRes.reclaimedCrown;
      if (token.isHostSetup && hostRes.challenge && hostRes.challenge.status === 'open') {
        await ensureCustomChallengePost({
          challenge: hostRes.challenge,
          allowRunAsUser: false,
        });
      }
    }
  } else {
    const finishRes = await recordCustomChallengerFinishWithMeta({
      challengeId: challenge.id,
      user: prof,
      timeMs: passed ? timeMs : null,
      completed: passed,
      accuracyPct: validation.accuracyPct,
      keyLog,
      nowMs,
    });
    tookLead = finishRes.tookLead;
    if (
      finishRes.leadChangedToChallenger &&
      passed &&
      timeMs !== null &&
      finishRes.leaderChangedAt !== null &&
      finishRes.challenge
    ) {
      await submitCustomChallengeLeadAlertComment({
        challengeId: finishRes.challenge.id,
        postId: finishRes.challenge.postId,
        hostUserId: finishRes.challenge.hostUserId,
        hostUsername: finishRes.challenge.hostUsername,
        challengerUserId: player.userId,
        challengerUsername: prof.username,
        ruleLabel: finishRes.challenge.ruleLabel,
        challengerTimeMs: timeMs,
        hostTimeMs: finishRes.challenge.hostTimeMs,
        leaderChangedAt: finishRes.leaderChangedAt,
      }).catch(() => undefined);
    }
  }

  const view = await getCustomChallengeView({
    id: challenge.id,
    viewerUserId: player.userId,
    dayKey: getUtcDayKey(nowMs),
    nowMs,
  });

  const beatHost = Boolean(
    !token.isHostSetup &&
      !isHostReplay &&
      passed &&
      timeMs !== null &&
      challenge.hostTimeMs !== null &&
      timeMs < challenge.hostTimeMs
  );

  const consumed = await consumeCustomChallengeRaceToken(body.raceId, player.userId);
  if (!consumed) {
    return c.json({ error: 'Invalid or used custom challenge raceId.' }, 409);
  }
  return c.json(
    {
      accepted: true,
      isHostSetup: token.isHostSetup,
      isHostReplay,
      hostReclaimedCrown,
      tookLead,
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
  } finally {
    await redis.del(customInflightKey).catch(() => undefined);
  }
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
  if (challenge.status === 'awaiting-host' || !challenge.quotaCounted) {
    return c.json({ error: 'Finish setting up this challenge before publishing its Reddit post.' }, 400);
  }
  if (challenge.hostTimeMs === null && challenge.mode !== 'live') {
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
        authorName: challenge.hostUsername,
        view: existingView,
      },
      200
    );
  }

  const published = await ensureCustomChallengePost({
    challenge,
    allowRunAsUser: body.allowRunAsUser !== false,
  });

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
      authorName: published.authorName,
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
  if (
    challenge.status === 'closed' ||
    challenge.status === 'awaiting-host' ||
    (challenge.expiresAt !== null && nowMs >= challenge.expiresAt)
  ) {
    return c.json({ error: 'This challenge is not open for live requests.' }, 400);
  }
  const callerPart = Object.prototype.hasOwnProperty.call(challenge.participants, player.userId)
    ? challenge.participants[player.userId]
    : undefined;
  if (callerPart?.status === 'declined' || (challenge.approveJoiners && callerPart?.status !== 'approved')) {
    return c.json({ error: 'You must be approved in this challenge to request a live duel.' }, 403);
  }
  const cdOk = await checkRateLimit({
    scope: `live-req:${challenge.id}`,
    subject: player.userId,
    maxCount: 1,
    windowSec: 60,
  });
  if (!cdOk) {
    return c.json({ error: 'Please wait a minute before sending another live invite.' }, 429);
  }
  const prof = await getOrCreateProfile({
    userId: player.userId,
    username: player.username,
    snoovatarUrl: player.snoovatarUrl,
  });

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
    3,
    challenge.taunts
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

// ---------- Voice Welcome & Rule Explainer Persistence (v0.0.17: keyed by ruleId) ----------

v14Routes.post('/voice/welcome-seen', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ ok: true, persisted: false }, 200);
  await markVoiceWelcomeSeen(player.userId);
  return c.json({ ok: true, persisted: true }, 200);
});

v14Routes.post('/voice/explainer-seen', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ ok: true, persisted: false }, 200);
  const body = await c.req
    .json<{ dayKey?: string; ruleId?: string; mode?: string }>()
    .catch(() => ({
      dayKey: undefined,
      ruleId: undefined,
      mode: undefined,
    }));
  const dayKey = getUtcDayKey();
  const key = (body.ruleId || body.mode || '').trim();
  if (!key || !/^[a-z0-9:_-]{2,64}$/i.test(key)) {
    return c.json({ error: 'Invalid explainer ruleId.' }, 400);
  }
  await markVoiceExplainerSeen(player.userId, dayKey, key);
  return c.json({ ok: true, persisted: true, ruleId: key }, 200);
});

v14Routes.post('/voice/feature-explainer-seen', async (c) => {
  const player = await resolveCurrentRedditPlayer();
  if (!player) return c.json({ ok: true, persisted: false }, 200);
  const body = await c.req
    .json<{ featureId?: string }>()
    .catch(() => ({ featureId: undefined }));
  const featureId = (body.featureId ?? '').trim();
  if (!isValidFeatureExplainerId(featureId)) {
    return c.json({ error: 'Invalid featureId.' }, 400);
  }
  await markVoiceFeatureExplainerSeen(player.userId, featureId);
  return c.json({ ok: true, persisted: true, featureId }, 200);
});
