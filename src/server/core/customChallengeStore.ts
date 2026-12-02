import { context, reddit, redis } from '@devvit/web/server';
import { getUtcDayKey } from '../../shared/calendar';
import {
  CUSTOM_CHALLENGE_DAILY_LIMIT,
  CUSTOM_CHALLENGE_LIVE_HOST_TIMEOUT_MS,
  CUSTOM_CHALLENGE_RULES,
  buildCustomChallengeView,
  evaluateCustomChallengeEditImpact,
  getCustomChallengeJoinedCount,
  getCustomChallengeRule,
  getCustomChallengeSequence,
} from '../../shared/customChallenge';
import { buildBotGhostOffsets, extractOffsetsFromKeyLog } from '../../shared/ghosts';
import { PAR_MS } from '../../shared/par';
import {
  buildRedditPostPermalink,
  generateChallengeJoinCode,
  isValidChallengeJoinCode,
  normalizeChallengeJoinCode,
} from '../../shared/shareLinks';
import type {
  CustomChallenge,
  CustomChallengeEntry,
  CustomChallengeLimit,
  CustomChallengeMode,
  CustomChallengeRuleId,
  CustomChallengeView,
  FriendTauntConfig,
  GhostRun,
  KeyLogEntry,
  MyChallengeSummary,
  MyChallengesResponse,
  PlayerProfile,
} from '../../shared/types';
import {
  REDIS_KEYS,
  createRandomId,
  getUserRulePbGhost,
  saveUserRulePbGhostIfFaster,
  tryAcquireAtomicLock,
} from './redisStore';

type StoredCustomRaceToken = {
  raceId: string;
  challengeId: string;
  userId: string;
  isHostSetup: boolean;
  ruleId: CustomChallengeRuleId;
  canonicalRuleId: string;
  sequence: string[];
  limitMs: number;
  issuedAtMs: number;
  used: boolean;
};

const CUSTOM_RACE_TTL_SEC = 600;
export const FINISHED_CHALLENGE_TTL_SEC = 30 * 24 * 3600; // 30 days
const DRAFT_TTL_SEC = 30 * 60; // 30 min for uncounted awaiting-host drafts
const CHALLENGE_LIMIT_TTL_SEC = 48 * 3600;

function isStandardRuleSequenceForPb(challenge: CustomChallenge): boolean {
  const stdRule = getCustomChallengeRule(challenge.ruleId);
  const stdSeq = getCustomChallengeSequence(challenge.ruleId);
  return (
    challenge.limitMs === stdRule.limitMs &&
    challenge.sequence.length === stdSeq.length &&
    challenge.sequence.join('') === stdSeq.join('')
  );
}

async function withChallengeMutationLock<T>(
  challengeId: string,
  fn: () => Promise<T>
): Promise<T> {
  const lockKey = `custom:lock:${challengeId}`;
  let acquired = false;
  for (let i = 0; i < 10; i++) {
    acquired = await tryAcquireAtomicLock(lockKey, 8).catch(() => true);
    if (acquired) break;
    await new Promise((r) => setTimeout(r, 35));
  }
  try {
    return await fn();
  } finally {
    if (acquired) {
      await redis.del(lockKey).catch(() => undefined);
    }
  }
}

async function readDailyChallengeUsedCount(userId: string, dayKey: string): Promise<number> {
  const raw = await redis.get(REDIS_KEYS.challengeLimit(userId, dayKey));
  const used = raw ? Number.parseInt(raw, 10) : 0;
  return Number.isFinite(used) && used > 0 ? used : 0;
}

export async function getRemainingCustomChallengeQuota(
  userId: string,
  dayKey: string
): Promise<number> {
  const used = await readDailyChallengeUsedCount(userId, dayKey);
  return Math.max(0, CUSTOM_CHALLENGE_DAILY_LIMIT - used);
}

/**
 * Counts a challenge against the host's daily quota (`challengeLimit:{userId}:{dayKey}`)
 * ONLY after the challenge has been saved and opened, and never double-counts.
 */
async function consumeChallengeDailyQuotaOnce(
  challenge: CustomChallenge,
  dayKey: string
): Promise<{ ok: true; remainingDailyQuota: number } | { ok: false; error: string }> {
  if (challenge.quotaCounted) {
    return {
      ok: true,
      remainingDailyQuota: await getRemainingCustomChallengeQuota(challenge.hostUserId, dayKey),
    };
  }
  const countKey = REDIS_KEYS.challengeLimit(challenge.hostUserId, dayKey);
  const currentCount = await readDailyChallengeUsedCount(challenge.hostUserId, dayKey);
  if (currentCount >= CUSTOM_CHALLENGE_DAILY_LIMIT) {
    return {
      ok: false,
      error: `Daily limit reached (${CUSTOM_CHALLENGE_DAILY_LIMIT}/${CUSTOM_CHALLENGE_DAILY_LIMIT} custom challenges today).`,
    };
  }

  const nextCount = await redis.incrBy(countKey, 1);
  if (nextCount === 1) {
    await redis.expire(countKey, CHALLENGE_LIMIT_TTL_SEC);
  }
  if (nextCount > CUSTOM_CHALLENGE_DAILY_LIMIT) {
    await redis.incrBy(countKey, -1).catch(() => undefined);
    return {
      ok: false,
      error: `Daily limit reached (${CUSTOM_CHALLENGE_DAILY_LIMIT}/${CUSTOM_CHALLENGE_DAILY_LIMIT} custom challenges today).`,
    };
  }

  challenge.quotaCounted = true;
  return {
    ok: true,
    remainingDailyQuota: Math.max(0, CUSTOM_CHALLENGE_DAILY_LIMIT - nextCount),
  };
}

async function generateUniqueJoinCode(fallbackSeed: string): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateChallengeJoinCode();
    const existing = await redis.get(REDIS_KEYS.customJoinCode(candidate));
    if (!existing) return candidate;
  }
  return generateChallengeJoinCode(fallbackSeed);
}

function computeChallengeTtlSec(challenge: CustomChallenge, nowMs: number): number | null {
  if (challenge.status === 'awaiting-host' && !challenge.quotaCounted) {
    return DRAFT_TTL_SEC;
  }
  const isExpired = challenge.expiresAt !== null && nowMs >= challenge.expiresAt;
  const isFinished = challenge.status === 'closed' || isExpired;
  if (isFinished) {
    const endedAt = challenge.closedAt ?? challenge.expiresAt ?? nowMs;
    const remainingFromEndSec = Math.ceil(
      (endedAt + FINISHED_CHALLENGE_TTL_SEC * 1000 - nowMs) / 1000
    );
    return Math.max(3600, Math.min(FINISHED_CHALLENGE_TTL_SEC, remainingFromEndSec));
  }
  if (challenge.expiresAt !== null) {
    const remainingOpenSec = Math.max(0, Math.ceil((challenge.expiresAt - nowMs) / 1000));
    return remainingOpenSec + FINISHED_CHALLENGE_TTL_SEC;
  }
  // Open, no time limit: persist permanently (no artificial 31-day deletion)
  return null;
}

export async function createCustomChallenge(params: {
  host: Pick<PlayerProfile, 'userId' | 'username' | 'snoovatarUrl' | 'countryCode'>;
  dayKey: string;
  mode: CustomChallengeMode;
  ruleId: CustomChallengeRuleId;
  customTitle?: string | null | undefined;
  customDescription?: string | null | undefined;
  limitMs?: number | undefined;
  sequence?: string[] | undefined;
  playerLimit: CustomChallengeLimit;
  durationMs: number | null;
  durationLabel?: string | undefined;
  approveJoiners: boolean;
  usePbGhost?: boolean | undefined;
  skipGhost?: boolean | undefined;
  taunts?: FriendTauntConfig | undefined;
  nowMs?: number | undefined;
}): Promise<
  { ok: true; challenge: CustomChallenge; remainingDailyQuota: number } | { ok: false; error: string }
> {
  const nowMs = params.nowMs ?? Date.now();
  const currentCount = await readDailyChallengeUsedCount(params.host.userId, params.dayKey);
  if (currentCount >= CUSTOM_CHALLENGE_DAILY_LIMIT) {
    return {
      ok: false,
      error: `Daily limit reached (${CUSTOM_CHALLENGE_DAILY_LIMIT}/${CUSTOM_CHALLENGE_DAILY_LIMIT} custom challenges today).`,
    };
  }

  const rule = getCustomChallengeRule(params.ruleId);
  const defaultSequence = getCustomChallengeSequence(params.ruleId);
  const sequence =
    params.sequence && params.sequence.length > 0 ? [...params.sequence] : defaultSequence;
  const limitMs =
    typeof params.limitMs === 'number' && Number.isFinite(params.limitMs)
      ? params.limitMs
      : rule.limitMs;
  const customSequenceOrLimit =
    sequence.join('') !== defaultSequence.join('') || limitMs !== rule.limitMs;
  const id = createRandomId('cc');
  const joinCode = await generateUniqueJoinCode(id);
  const expiresAt = params.durationMs !== null ? nowMs + params.durationMs : null;

  let hostTimeMs: number | null = null;
  let hostGhost: GhostRun | null = null;
  let initialStatus: CustomChallenge['status'] = 'awaiting-host';
  const initialEntries: CustomChallengeEntry[] = [];

  if (params.usePbGhost && !params.skipGhost && !customSequenceOrLimit) {
    const pb = await getUserRulePbGhost(params.host.userId, rule.canonicalRuleId);
    if (pb) {
      hostTimeMs = pb.timeMs;
      hostGhost = {
        userId: pb.userId,
        username: pb.username,
        snoovatarUrl: pb.snoovatarUrl,
        totalMs: pb.timeMs,
        offsetsMs: pb.offsetsMs,
        isBot: false,
      };
      initialStatus = 'open';
      initialEntries.push({
        userId: params.host.userId,
        username: params.host.username,
        snoovatarUrl: params.host.snoovatarUrl,
        countryCode: params.host.countryCode,
        bestTimeMs: pb.timeMs,
        completed: true,
        beatHost: false,
        accuracyPct: 100,
        updatedAt: nowMs,
      });
    }
  } else if (params.mode === 'live' && params.skipGhost) {
    initialStatus = 'open';
  }

  const challenge: CustomChallenge = {
    id,
    joinCode,
    postId: null,
    postUrl: null,
    dayKey: params.dayKey,
    hostUserId: params.host.userId,
    hostUsername: params.host.username,
    hostSnoovatarUrl: params.host.snoovatarUrl,
    hostCountryCode: params.host.countryCode,
    mode: params.mode,
    ruleId: rule.id,
    canonicalRuleId: rule.canonicalRuleId,
    explainerClipId: rule.explainerClipId,
    ruleLabel: rule.label,
    ruleDescription: rule.description,
    ...(params.customTitle ? { customTitle: params.customTitle } : {}),
    ...(params.customDescription ? { customDescription: params.customDescription } : {}),
    sequence,
    limitMs,
    clickOnly: rule.clickOnly,
    suddenDeath: rule.suddenDeath,
    blackoutImmediate: rule.blackoutImmediate,
    mirrored: rule.mirrored,
    playerLimit: params.playerLimit,
    durationMs: params.durationMs,
    ...(params.durationLabel ? { durationLabel: params.durationLabel } : {}),
    approveJoiners: params.approveJoiners,
    createdAt: nowMs,
    expiresAt,
    closedAt: null,
    quotaCounted: false,
    status: initialStatus,
    hostTimeMs,
    hostGhost,
    hostLastActiveAt: nowMs,
    ...(params.taunts ? { taunts: params.taunts } : {}),
    participants: {
      [params.host.userId]: {
        userId: params.host.userId,
        username: params.host.username,
        snoovatarUrl: params.host.snoovatarUrl,
        countryCode: params.host.countryCode,
        status: 'approved',
        requestedAt: nowMs,
      },
    },
    entries: initialEntries,
    liveInviteRoomByUser: {},
  };

  // Save first so failed saves NEVER burn daily quota.
  await saveCustomChallenge(challenge, nowMs);

  // Only count quota & index under "My Challenges" once the challenge is actually open.
  // Drafts in `awaiting-host` count ONLY when the host completes their setup run.
  if (initialStatus === 'open') {
    const quotaRes = await consumeChallengeDailyQuotaOnce(challenge, params.dayKey);
    if (!quotaRes.ok) {
      await redis.del(REDIS_KEYS.customChallenge(challenge.id)).catch(() => undefined);
      await redis.del(REDIS_KEYS.customJoinCode(joinCode)).catch(() => undefined);
      return quotaRes;
    }
    await Promise.all([
      saveCustomChallenge(challenge, nowMs),
      redis.zAdd(REDIS_KEYS.userChallengesMade(params.host.userId), {
        member: challenge.id,
        score: challenge.createdAt,
      }),
    ]);
    return {
      ok: true,
      challenge,
      remainingDailyQuota: quotaRes.remainingDailyQuota,
    };
  }

  return {
    ok: true,
    challenge,
    remainingDailyQuota: Math.max(0, CUSTOM_CHALLENGE_DAILY_LIMIT - currentCount),
  };
}

function normalizeLoadedChallenge(raw: CustomChallenge): CustomChallenge {
  const rule = getCustomChallengeRule(raw.ruleId);
  return {
    ...raw,
    joinCode: raw.joinCode || generateChallengeJoinCode(raw.id),
    mode: raw.mode === 'live' ? 'live' : 'ghost',
    canonicalRuleId: raw.canonicalRuleId || rule.canonicalRuleId,
    explainerClipId: raw.explainerClipId || rule.explainerClipId,
    durationMs:
      raw.durationMs !== undefined
        ? raw.durationMs
        : raw.durationHours
          ? raw.durationHours * 3_600_000
          : null,
    expiresAt: raw.expiresAt ?? null,
    closedAt: raw.closedAt ?? null,
    quotaCounted: raw.quotaCounted ?? raw.status !== 'awaiting-host',
  };
}

export async function getCustomChallenge(id: string): Promise<CustomChallenge | null> {
  const raw = await redis.get(REDIS_KEYS.customChallenge(id));
  if (!raw) return null;
  try {
    return normalizeLoadedChallenge(JSON.parse(raw) as CustomChallenge);
  } catch {
    return null;
  }
}

export async function getCustomChallengeByJoinCode(code: string): Promise<CustomChallenge | null> {
  const normalized = normalizeChallengeJoinCode(code);
  if (!isValidChallengeJoinCode(normalized)) return null;
  const challengeId = await redis.get(REDIS_KEYS.customJoinCode(normalized));
  if (!challengeId) return null;
  return getCustomChallenge(challengeId);
}

export async function indexChallengeForParticipants(challenge: CustomChallenge): Promise<void> {
  if (
    challenge.status === 'awaiting-host' &&
    challenge.hostTimeMs === null &&
    challenge.entries.length === 0
  ) {
    return;
  }

  const score = Number.isFinite(challenge.createdAt) ? challenge.createdAt : Date.now();
  const ops: Promise<unknown>[] = [
    redis.zAdd(REDIS_KEYS.allCustomChallenges, { member: challenge.id, score }),
    redis.zAdd(REDIS_KEYS.userChallengesMade(challenge.hostUserId), {
      member: challenge.id,
      score,
    }),
  ];

  const joinedUserIds = new Set<string>();
  for (const participant of Object.values(challenge.participants ?? {})) {
    if (
      participant?.userId &&
      participant.userId !== challenge.hostUserId &&
      participant.status === 'approved'
    ) {
      joinedUserIds.add(participant.userId);
    }
  }
  for (const entry of challenge.entries ?? []) {
    if (entry?.userId && entry.userId !== challenge.hostUserId) {
      joinedUserIds.add(entry.userId);
    }
  }

  for (const uid of joinedUserIds) {
    ops.push(
      redis.zAdd(REDIS_KEYS.userChallengesJoined(uid), {
        member: challenge.id,
        score,
      })
    );
  }

  await Promise.all(ops);
}

export async function saveCustomChallenge(
  challenge: CustomChallenge,
  nowMs: number = Date.now()
): Promise<void> {
  const joinCode = challenge.joinCode || generateChallengeJoinCode(challenge.id);
  challenge.joinCode = joinCode;
  const ttlSec = computeChallengeTtlSec(challenge, nowMs);
  const setOpts = ttlSec !== null ? { expiration: new Date(nowMs + ttlSec * 1000) } : undefined;
  const ops: Promise<unknown>[] = [
    redis.set(REDIS_KEYS.customChallenge(challenge.id), JSON.stringify(challenge), setOpts),
    redis.set(REDIS_KEYS.customJoinCode(joinCode), challenge.id, setOpts),
  ];
  if (challenge.postId) {
    const barePostId = challenge.postId.replace(/^t3_/, '');
    const postKeyIds = Array.from(
      new Set([challenge.postId, barePostId, barePostId ? `t3_${barePostId}` : ''].filter(Boolean))
    );
    ops.push(redis.set(REDIS_KEYS.challengePost(challenge.id), challenge.postId, setOpts));
    for (const pid of postKeyIds) {
      ops.push(redis.set(REDIS_KEYS.postCustomChallenge(pid), challenge.id, setOpts));
    }
  }
  await Promise.all(ops);
  await indexChallengeForParticipants(challenge).catch(() => undefined);
}

async function applyLiveHostAbsenceFallbackIfNeeded(
  challenge: CustomChallenge,
  nowMs: number
): Promise<boolean> {
  if (
    challenge.mode === 'live' &&
    challenge.status === 'open' &&
    nowMs - challenge.hostLastActiveAt >= CUSTOM_CHALLENGE_LIVE_HOST_TIMEOUT_MS
  ) {
    if (challenge.hostGhost) {
      challenge.mode = 'ghost';
      challenge.liveAutoFellBackToGhost = true;
    } else {
      challenge.status = 'closed';
      challenge.closedAt = nowMs;
    }
    await saveCustomChallenge(challenge, nowMs);
    return true;
  }
  return false;
}

export async function getCustomChallengeView(params: {
  id: string;
  viewerUserId: string | null;
  dayKey: string;
  nowMs?: number | undefined;
}): Promise<CustomChallengeView | null> {
  let challenge = await getCustomChallenge(params.id);
  if (!challenge) return null;
  const nowMs = params.nowMs ?? Date.now();
  if (params.viewerUserId && params.viewerUserId === challenge.hostUserId) {
    // Only refresh hostLastActiveAt inside a mutation lock (and at most once per 30s) so host polls cannot clobber concurrent finishes
    if (
      challenge.mode === 'live' &&
      challenge.status === 'open' &&
      nowMs - challenge.hostLastActiveAt >= 30_000
    ) {
      challenge =
        (await withChallengeMutationLock(params.id, async () => {
          const fresh = await getCustomChallenge(params.id);
          if (!fresh) return null;
          fresh.hostLastActiveAt = nowMs;
          await saveCustomChallenge(fresh, nowMs);
          return fresh;
        })) ?? challenge;
    }
  } else {
    await applyLiveHostAbsenceFallbackIfNeeded(challenge, nowMs);
    await indexChallengeForParticipants(challenge).catch(() => undefined);
  }
  const quota = params.viewerUserId
    ? await getRemainingCustomChallengeQuota(params.viewerUserId, params.dayKey)
    : CUSTOM_CHALLENGE_DAILY_LIMIT;
  return buildCustomChallengeView({
    challenge,
    viewerUserId: params.viewerUserId,
    remainingDailyQuota: quota,
    nowMs,
  });
}

export type EditCustomChallengeResult =
  | {
      ok: true;
      challenge: CustomChallenge;
      boardReset: boolean;
      needsHostSetupRun: boolean;
      reopened: boolean;
    }
  | {
      ok: false;
      status: 400 | 403 | 404 | 409;
      error: string;
      requiresConfirmReset?: boolean | undefined;
      affectedPlayersCount?: number | undefined;
    };

/**
 * Edits an existing custom challenge IN PLACE without changing its id, joinCode,
 * Reddit postId/postUrl, or consuming any of the host's daily challenge quota.
 */
export async function editCustomChallenge(params: {
  challengeId: string;
  editorUserId: string;
  customTitle?: string | null | undefined;
  customDescription?: string | null | undefined;
  mode: CustomChallengeMode;
  ruleId: CustomChallengeRuleId;
  limitMs: number;
  sequence: string[];
  playerLimit: CustomChallengeLimit;
  durationMs: number | null;
  durationLabel?: string | undefined;
  updateDuration?: boolean | undefined;
  approveJoiners: boolean;
  taunts?: FriendTauntConfig | undefined;
  confirmBoardReset?: boolean | undefined;
  nowMs?: number | undefined;
}): Promise<EditCustomChallengeResult> {
  const challenge = await getCustomChallenge(params.challengeId);
  if (!challenge) {
    return { ok: false, status: 404, error: 'Challenge not found.' };
  }
  if (challenge.hostUserId !== params.editorUserId) {
    return { ok: false, status: 403, error: 'Only the host can edit this challenge.' };
  }

  const nowMs = params.nowMs ?? Date.now();
  const joinedCount = getCustomChallengeJoinedCount(challenge);
  if (params.playerLimit !== null && params.playerLimit < joinedCount) {
    return {
      ok: false,
      status: 400,
      error: `Cannot lower max players to ${params.playerLimit} — ${joinedCount} ${joinedCount === 1 ? 'player has' : 'players have'} already joined.`,
    };
  }

  const rule = getCustomChallengeRule(params.ruleId);
  const nextSequence =
    params.sequence.length > 0 ? [...params.sequence] : getCustomChallengeSequence(params.ruleId);
  const impact = evaluateCustomChallengeEditImpact({
    existing: challenge,
    playedCount: challenge.entries.length,
    next: {
      mode: params.mode,
      ruleId: rule.id,
      limitMs: params.limitMs,
      sequence: nextSequence,
    },
  });

  if (impact.requiresBoardReset && !params.confirmBoardReset) {
    const n = impact.playedCount;
    return {
      ok: false,
      status: 409,
      requiresConfirmReset: true,
      affectedPlayersCount: n,
      error: `This resets the board. ${n} ${n === 1 ? "player's time" : "players' times"} will be cleared.`,
    };
  }

  // Apply text & metadata updates (keeping id, joinCode, postId, postUrl, quotaCounted untouched)
  challenge.customTitle = params.customTitle ?? null;
  challenge.customDescription = params.customDescription ?? null;
  challenge.mode = params.mode;
  challenge.ruleId = rule.id;
  challenge.canonicalRuleId = rule.canonicalRuleId;
  challenge.explainerClipId = rule.explainerClipId;
  challenge.ruleLabel = rule.label;
  challenge.ruleDescription = rule.description;
  challenge.clickOnly = rule.clickOnly;
  challenge.suddenDeath = rule.suddenDeath;
  challenge.blackoutImmediate = rule.blackoutImmediate;
  challenge.mirrored = rule.mirrored;
  challenge.limitMs = params.limitMs;
  challenge.sequence = nextSequence;
  challenge.playerLimit = params.playerLimit;
  challenge.approveJoiners = params.approveJoiners;
  if (params.taunts !== undefined) {
    challenge.taunts = params.taunts;
  }

  // Handle duration updates & reopening finished/expired challenges
  const wasClosedOrExpired =
    challenge.status === 'closed' || (challenge.expiresAt !== null && nowMs >= challenge.expiresAt);
  let reopened = false;
  if (params.updateDuration || wasClosedOrExpired) {
    challenge.durationMs = params.durationMs;
    if (params.durationLabel) {
      challenge.durationLabel = params.durationLabel;
    } else {
      delete challenge.durationLabel;
    }
    challenge.expiresAt = params.durationMs !== null ? nowMs + params.durationMs : null;
    if (wasClosedOrExpired && (challenge.expiresAt === null || challenge.expiresAt > nowMs)) {
      challenge.status = 'open';
      challenge.closedAt = null;
      reopened = true;
    }
  }

  // Fairness: reset standings when gameplay changed after players have played
  if (impact.requiresBoardReset) {
    challenge.entries = [];
    challenge.hostTimeMs = null;
    challenge.hostGhost = null;
    challenge.leaderChangedAt = null;
    challenge.hostReclaimedAt = null;
    challenge.rulesChangedResetAt = nowMs;
  }

  // Ghost mode with changed rule/sequence/time-limit requires a fresh host setup run
  if (impact.needsHostSetupRun) {
    challenge.hostTimeMs = null;
    challenge.hostGhost = null;
    if (challenge.status !== 'closed') {
      challenge.status = 'awaiting-host';
    }
  }

  // Never allow editing/reopening an uncounted draft into an open challenge without consuming daily quota
  if (
    !challenge.quotaCounted &&
    challenge.status !== 'awaiting-host' &&
    challenge.status !== 'closed'
  ) {
    const quotaRes = await consumeChallengeDailyQuotaOnce(challenge, getUtcDayKey(nowMs));
    if (!quotaRes.ok) {
      return { ok: false, status: 400, error: quotaRes.error };
    }
  }

  challenge.editedAt = nowMs;
  challenge.hostLastActiveAt = nowMs;

  await saveCustomChallenge(challenge, nowMs);
  return {
    ok: true,
    challenge,
    boardReset: impact.requiresBoardReset,
    needsHostSetupRun: impact.needsHostSetupRun,
    reopened,
  };
}

export async function closeCustomChallenge(params: {
  challengeId: string;
  hostUserId: string;
  nowMs?: number | undefined;
}): Promise<{ ok: true; challenge: CustomChallenge } | { ok: false; error: string }> {
  return withChallengeMutationLock(params.challengeId, async () => {
    const challenge = await getCustomChallenge(params.challengeId);
    if (!challenge) return { ok: false, error: 'Challenge not found.' };
    if (challenge.hostUserId !== params.hostUserId) {
      return { ok: false, error: 'Only the host can close this challenge.' };
    }
    const nowMs = params.nowMs ?? Date.now();
    challenge.status = 'closed';
    challenge.closedAt = challenge.closedAt ?? nowMs;
    challenge.hostLastActiveAt = nowMs;
    await saveCustomChallenge(challenge, nowMs);
    return { ok: true, challenge };
  });
}

export async function startLiveCustomChallenge(params: {
  challengeId: string;
  hostUserId: string;
  nowMs?: number | undefined;
}): Promise<{ ok: true; challenge: CustomChallenge } | { ok: false; error: string }> {
  return withChallengeMutationLock(params.challengeId, async () => {
    const challenge = await getCustomChallenge(params.challengeId);
    if (!challenge) return { ok: false, error: 'Challenge not found.' };
    if (challenge.hostUserId !== params.hostUserId) {
      return { ok: false, error: 'Only the host can start the Live race.' };
    }
    if (challenge.mode !== 'live') {
      return { ok: false, error: 'This is a Ghost challenge — joiners race anytime.' };
    }
    const nowMs = params.nowMs ?? Date.now();
    if (
      challenge.status === 'closed' ||
      (challenge.expiresAt !== null && nowMs >= challenge.expiresAt)
    ) {
      return { ok: false, error: 'This challenge is already closed.' };
    }
    if (challenge.status === 'awaiting-host' || !challenge.quotaCounted) {
      return { ok: false, error: 'Complete your initial setup run before starting this Live challenge.' };
    }
    challenge.status = 'live-racing';
    challenge.liveStartedAt = nowMs;
    challenge.hostLastActiveAt = nowMs;
    await saveCustomChallenge(challenge, nowMs);
    return { ok: true, challenge };
  });
}

export async function issueCustomChallengeRaceToken(params: {
  challenge: CustomChallenge;
  userId: string;
  isHostSetup: boolean;
  nowMs?: number | undefined;
}): Promise<StoredCustomRaceToken> {
  const nowMs = params.nowMs ?? Date.now();
  const token: StoredCustomRaceToken = {
    raceId: createRandomId('ccrace'),
    challengeId: params.challenge.id,
    userId: params.userId,
    isHostSetup: params.isHostSetup,
    ruleId: params.challenge.ruleId,
    canonicalRuleId: params.challenge.canonicalRuleId,
    sequence: params.challenge.sequence,
    limitMs: params.challenge.limitMs,
    issuedAtMs: nowMs,
    used: false,
  };
  await redis.set(REDIS_KEYS.customRace(token.raceId), JSON.stringify(token), {
    expiration: new Date(nowMs + CUSTOM_RACE_TTL_SEC * 1000),
  });
  return token;
}

export async function consumeCustomChallengeRaceToken(
  raceId: string,
  userId: string
): Promise<StoredCustomRaceToken | null> {
  if (!/^ccrace_[a-z0-9]+_[a-f0-9]{12}$/i.test(raceId)) return null;
  const key = REDIS_KEYS.customRace(raceId);
  if (typeof redis.watch === 'function') {
    for (let attempt = 0; attempt < 3; attempt++) {
      const txn = await redis.watch(key);
      const raw = await redis.get(key);
      if (!raw) {
        await txn.unwatch();
        return null;
      }
      let parsed: StoredCustomRaceToken;
      try {
        parsed = JSON.parse(raw) as StoredCustomRaceToken;
      } catch {
        await txn.unwatch();
        return null;
      }
      if (parsed.used || parsed.userId !== userId) {
        await txn.unwatch();
        return null;
      }
      await txn.multi();
      await txn.set(key, JSON.stringify({ ...parsed, used: true }), {
        expiration: new Date(Date.now() + 60_000),
      });
      const res = await txn.exec();
      if (res) return parsed;
    }
    return null;
  }

  const raw = await redis.get(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredCustomRaceToken;
    if (parsed.used || parsed.userId !== userId) return null;
    const won = await tryAcquireAtomicLock(`${key}:used`, 120);
    if (!won) return null;
    await redis.set(key, JSON.stringify({ ...parsed, used: true }), {
      expiration: new Date(Date.now() + 60_000),
    });
    return parsed;
  } catch {
    return null;
  }
}

function getSortedCompletedCustomEntries(entries: CustomChallengeEntry[]): CustomChallengeEntry[] {
  return entries
    .filter((e) => e.completed && e.bestTimeMs !== null)
    .sort((a, b) => {
      const at = a.bestTimeMs ?? Number.MAX_SAFE_INTEGER;
      const bt = b.bestTimeMs ?? Number.MAX_SAFE_INTEGER;
      if (at !== bt) return at - bt;
      return a.updatedAt - b.updatedAt;
    });
}

export type HostCustomFinishResult = {
  challenge: CustomChallenge | null;
  improvedHostTime: boolean;
  reclaimedCrown: boolean;
};

export async function recordHostCustomFinishWithMeta(params: {
  challengeId: string;
  hostProfile: Pick<PlayerProfile, 'userId' | 'username' | 'snoovatarUrl' | 'countryCode'>;
  timeMs: number;
  accuracyPct: number;
  keyLog: KeyLogEntry[];
  dayKey?: string | undefined;
  nowMs?: number | undefined;
}): Promise<HostCustomFinishResult> {
  return withChallengeMutationLock(params.challengeId, async () => {
    const challenge = await getCustomChallenge(params.challengeId);
    if (!challenge || challenge.hostUserId !== params.hostProfile.userId) {
      return { challenge: null, improvedHostTime: false, reclaimedCrown: false };
    }
    const nowMs = params.nowMs ?? Date.now();
    const effectiveDayKey = params.dayKey ?? challenge.dayKey;
    const wasAwaitingHost = challenge.status === 'awaiting-host';

    // Consume daily quota BEFORE mutating hostTimeMs/entries/status so quota exhaustion never leaves partial state
    if (!challenge.quotaCounted) {
      const quotaRes = await consumeChallengeDailyQuotaOnce(challenge, effectiveDayKey);
      if (!quotaRes.ok) {
        return { challenge: null, improvedHostTime: false, reclaimedCrown: false };
      }
    }

    const offsetsMs = extractOffsetsFromKeyLog(params.keyLog);
    const safeOffsets =
      offsetsMs.length === challenge.sequence.length
        ? offsetsMs
        : buildBotGhostOffsets(Math.max(PAR_MS.classic, params.timeMs), challenge.sequence.length);

    // Save/update personal-best ghost ONLY when sequence & limit match the standard rule (never let a 5-letter custom sequence poison 26-letter PB ghosts!)
    if (isStandardRuleSequenceForPb(challenge)) {
      await saveUserRulePbGhostIfFaster({
        userId: params.hostProfile.userId,
        username: params.hostProfile.username,
        snoovatarUrl: params.hostProfile.snoovatarUrl,
        ruleId: challenge.canonicalRuleId,
        timeMs: params.timeMs,
        offsetsMs: safeOffsets,
        nowMs,
      }).catch(() => undefined);
    }

    const shouldUpdateHostBest =
      wasAwaitingHost || challenge.hostTimeMs === null || params.timeMs < challenge.hostTimeMs;

    if (!shouldUpdateHostBest) {
      challenge.hostLastActiveAt = nowMs;
      await saveCustomChallenge(challenge, nowMs);
      return { challenge, improvedHostTime: false, reclaimedCrown: false };
    }

    const leaderBefore = getSortedCompletedCustomEntries(challenge.entries)[0]?.userId ?? null;

    const hostGhost: GhostRun = {
      userId: params.hostProfile.userId,
      username: params.hostProfile.username,
      snoovatarUrl: params.hostProfile.snoovatarUrl,
      totalMs: params.timeMs,
      offsetsMs: safeOffsets,
      isBot: false,
    };

    challenge.hostTimeMs = params.timeMs;
    challenge.hostGhost = hostGhost;
    challenge.hostLastActiveAt = nowMs;
    if (wasAwaitingHost) {
      challenge.status = 'open';
    }

    const hostEntry: CustomChallengeEntry = {
      userId: params.hostProfile.userId,
      username: params.hostProfile.username,
      snoovatarUrl: params.hostProfile.snoovatarUrl,
      countryCode: params.hostProfile.countryCode,
      bestTimeMs: params.timeMs,
      completed: true,
      beatHost: false,
      accuracyPct: params.accuracyPct,
      updatedAt: nowMs,
      keyLog: params.keyLog,
    };

    const prevIdx = challenge.entries.findIndex((e) => e.userId === params.hostProfile.userId);
    if (prevIdx >= 0) {
      challenge.entries[prevIdx] = hostEntry;
    } else {
      challenge.entries.push(hostEntry);
    }

    for (const entry of challenge.entries) {
      if (entry.userId !== challenge.hostUserId) {
        entry.beatHost = Boolean(
          entry.completed && entry.bestTimeMs !== null && entry.bestTimeMs < params.timeMs
        );
      }
    }

    const leaderAfter = getSortedCompletedCustomEntries(challenge.entries)[0]?.userId ?? null;
    const reclaimedCrown = Boolean(
      !wasAwaitingHost &&
        leaderBefore &&
        leaderBefore !== challenge.hostUserId &&
        leaderAfter === challenge.hostUserId
    );
    if (reclaimedCrown) {
      challenge.hostReclaimedAt = nowMs;
      challenge.leaderChangedAt = nowMs;
    }

    await saveCustomChallenge(challenge, nowMs);

    await redis.zAdd(REDIS_KEYS.userChallengesMade(challenge.hostUserId), {
      member: challenge.id,
      score: challenge.createdAt,
    });

    return { challenge, improvedHostTime: true, reclaimedCrown };
  });
}

export async function recordHostCustomFinish(params: {
  challengeId: string;
  hostProfile: Pick<PlayerProfile, 'userId' | 'username' | 'snoovatarUrl' | 'countryCode'>;
  timeMs: number;
  accuracyPct: number;
  keyLog: KeyLogEntry[];
  dayKey?: string | undefined;
  nowMs?: number | undefined;
}): Promise<CustomChallenge | null> {
  const res = await recordHostCustomFinishWithMeta(params);
  return res.challenge;
}

export async function joinOrRequestCustomChallenge(params: {
  challengeId: string;
  user: Pick<PlayerProfile, 'userId' | 'username' | 'snoovatarUrl' | 'countryCode'>;
  nowMs?: number | undefined;
}): Promise<
  { ok: true; challenge: CustomChallenge; status: 'approved' | 'pending' } | { ok: false; error: string }
> {
  return withChallengeMutationLock(params.challengeId, async () => {
    const challenge = await getCustomChallenge(params.challengeId);
    if (!challenge) {
      return { ok: false, error: 'Custom challenge not found.' };
    }
    const nowMs = params.nowMs ?? Date.now();
    await applyLiveHostAbsenceFallbackIfNeeded(challenge, nowMs);

    if (
      (challenge.expiresAt !== null && nowMs >= challenge.expiresAt) ||
      challenge.status === 'closed'
    ) {
      challenge.status = 'closed';
      challenge.closedAt = challenge.closedAt ?? challenge.expiresAt ?? nowMs;
      await saveCustomChallenge(challenge, nowMs);
      return { ok: false, error: 'This custom challenge has closed or expired.' };
    }
    if (challenge.status === 'awaiting-host') {
      return { ok: false, error: 'Host is still setting the initial time to beat.' };
    }

    const existing = Object.prototype.hasOwnProperty.call(challenge.participants, params.user.userId)
      ? challenge.participants[params.user.userId]
      : undefined;
    if (existing) {
      if (existing.status === 'declined') {
        return { ok: false, error: 'The host declined your join request.' };
      }
      if (existing.status === 'approved' && params.user.userId !== challenge.hostUserId) {
        await redis.zAdd(REDIS_KEYS.userChallengesJoined(params.user.userId), {
          member: challenge.id,
          score: challenge.createdAt,
        });
      }
      return { ok: true, challenge, status: existing.status };
    }

    const joinedCount = getCustomChallengeJoinedCount(challenge);
    if (challenge.playerLimit !== null && joinedCount >= challenge.playerLimit) {
      return { ok: false, error: 'This challenge is full.' };
    }

    const nextStatus: 'approved' | 'pending' = challenge.approveJoiners ? 'pending' : 'approved';
    challenge.participants[params.user.userId] = {
      userId: params.user.userId,
      username: params.user.username,
      snoovatarUrl: params.user.snoovatarUrl,
      countryCode: params.user.countryCode,
      status: nextStatus,
      requestedAt: nowMs,
    };

    const newJoinedCount = getCustomChallengeJoinedCount(challenge);
    // Live mode auto-starts when full; Ghost mode stays 'open' (isFull blocks new joiners while letting approved joiners race!)
    if (
      challenge.playerLimit !== null &&
      newJoinedCount >= challenge.playerLimit &&
      challenge.mode === 'live' &&
      challenge.status === 'open'
    ) {
      challenge.status = 'live-racing';
      challenge.liveStartedAt = nowMs;
    }

    await saveCustomChallenge(challenge, nowMs);
    if (nextStatus === 'approved' && params.user.userId !== challenge.hostUserId) {
      await redis.zAdd(REDIS_KEYS.userChallengesJoined(params.user.userId), {
        member: challenge.id,
        score: challenge.createdAt,
      });
    }
    return { ok: true, challenge, status: nextStatus };
  });
}

export async function decideCustomChallengeParticipant(params: {
  challengeId: string;
  hostUserId: string;
  targetUserId: string;
  decision: 'approve' | 'decline';
  nowMs?: number | undefined;
}): Promise<{ ok: true; challenge: CustomChallenge } | { ok: false; error: string }> {
  if (params.decision !== 'approve' && params.decision !== 'decline') {
    return { ok: false, error: 'Invalid decision.' };
  }
  return withChallengeMutationLock(params.challengeId, async () => {
    const challenge = await getCustomChallenge(params.challengeId);
    if (!challenge) return { ok: false, error: 'Challenge not found.' };
    if (challenge.hostUserId !== params.hostUserId) {
      return { ok: false, error: 'Only the host can approve or decline joiners.' };
    }
    if (params.targetUserId === challenge.hostUserId) {
      return { ok: false, error: 'Cannot approve or decline the host.' };
    }
    if (!Object.prototype.hasOwnProperty.call(challenge.participants, params.targetUserId)) {
      return { ok: false, error: 'Participant request not found.' };
    }
    const participant = challenge.participants[params.targetUserId];
    if (!participant) return { ok: false, error: 'Participant request not found.' };

    const nowMs = params.nowMs ?? Date.now();
    challenge.hostLastActiveAt = nowMs;

    if (params.decision === 'approve') {
      const joinedCount = getCustomChallengeJoinedCount(challenge);
      if (challenge.playerLimit !== null && joinedCount >= challenge.playerLimit) {
        return { ok: false, error: 'Player limit already reached.' };
      }
      participant.status = 'approved';
      if (
        challenge.playerLimit !== null &&
        joinedCount + 1 >= challenge.playerLimit &&
        challenge.mode === 'live' &&
        challenge.status === 'open'
      ) {
        challenge.status = 'live-racing';
        challenge.liveStartedAt = nowMs;
      }
    } else {
      participant.status = 'declined';
    }

    await saveCustomChallenge(challenge, nowMs);
    if (params.decision === 'approve' && params.targetUserId !== challenge.hostUserId) {
      await redis.zAdd(REDIS_KEYS.userChallengesJoined(params.targetUserId), {
        member: challenge.id,
        score: challenge.createdAt,
      });
    }
    return { ok: true, challenge };
  });
}

export type ChallengerCustomFinishResult = {
  challenge: CustomChallenge | null;
  tookLead: boolean;
  leadChangedToChallenger: boolean;
  leaderChangedAt: number | null;
};

export async function recordCustomChallengerFinishWithMeta(params: {
  challengeId: string;
  user: Pick<PlayerProfile, 'userId' | 'username' | 'snoovatarUrl' | 'countryCode'>;
  timeMs: number | null;
  completed: boolean;
  accuracyPct: number;
  keyLog: KeyLogEntry[];
  nowMs?: number | undefined;
}): Promise<ChallengerCustomFinishResult> {
  return withChallengeMutationLock(params.challengeId, async () => {
    const challenge = await getCustomChallenge(params.challengeId);
    if (!challenge) {
      return {
        challenge: null,
        tookLead: false,
        leadChangedToChallenger: false,
        leaderChangedAt: null,
      };
    }
    const nowMs = params.nowMs ?? Date.now();
    const leaderBefore = getSortedCompletedCustomEntries(challenge.entries)[0]?.userId ?? null;

    if (params.completed && params.timeMs !== null && isStandardRuleSequenceForPb(challenge)) {
      const offsetsMs = extractOffsetsFromKeyLog(params.keyLog);
      if (offsetsMs.length > 0) {
        await saveUserRulePbGhostIfFaster({
          userId: params.user.userId,
          username: params.user.username,
          snoovatarUrl: params.user.snoovatarUrl,
          ruleId: challenge.canonicalRuleId,
          timeMs: params.timeMs,
          offsetsMs,
          nowMs,
        }).catch(() => undefined);
      }
    }

    const beatHost = Boolean(
      params.completed &&
        params.timeMs !== null &&
        challenge.hostTimeMs !== null &&
        params.timeMs < challenge.hostTimeMs
    );

    const existingIdx = challenge.entries.findIndex((e) => e.userId === params.user.userId);
    const existing = existingIdx >= 0 ? challenge.entries[existingIdx] : undefined;

    let keepBestTime = existing?.bestTimeMs ?? null;
    let keepCompleted = existing?.completed ?? false;
    let keepBeatHost = existing?.beatHost ?? false;
    let keepAcc = existing?.accuracyPct ?? params.accuracyPct;
    let keepKeyLog = existing?.keyLog ?? params.keyLog;
    let keepUpdatedAt = existing?.updatedAt ?? nowMs;

    if (params.completed && params.timeMs !== null) {
      if (!keepCompleted || keepBestTime === null || params.timeMs < keepBestTime) {
        keepBestTime = params.timeMs;
        keepCompleted = true;
        keepBeatHost = beatHost;
        keepAcc = params.accuracyPct;
        keepKeyLog = params.keyLog;
        keepUpdatedAt = nowMs;
      }
    } else if (!existing) {
      keepCompleted = false;
      keepBestTime = null;
      keepUpdatedAt = nowMs;
    }

    const nextEntry: CustomChallengeEntry = {
      userId: params.user.userId,
      username: params.user.username,
      snoovatarUrl: params.user.snoovatarUrl,
      countryCode: params.user.countryCode,
      bestTimeMs: keepBestTime,
      completed: keepCompleted,
      beatHost: keepBeatHost,
      accuracyPct: keepAcc,
      updatedAt: keepUpdatedAt,
      keyLog: keepKeyLog,
    };

    if (existingIdx >= 0) {
      challenge.entries[existingIdx] = nextEntry;
    } else {
      challenge.entries.push(nextEntry);
    }

    const leaderAfter = getSortedCompletedCustomEntries(challenge.entries)[0] ?? null;
    const tookLead = Boolean(
      params.completed &&
        params.timeMs !== null &&
        leaderAfter &&
        leaderAfter.userId === params.user.userId &&
        leaderAfter.bestTimeMs === params.timeMs
    );
    const leadChangedToChallenger = Boolean(
      leaderAfter &&
        leaderAfter.userId !== challenge.hostUserId &&
        leaderAfter.userId !== leaderBefore &&
        leaderAfter.bestTimeMs !== null &&
        (challenge.hostTimeMs === null || leaderAfter.bestTimeMs < challenge.hostTimeMs)
    );
    if (leadChangedToChallenger) {
      challenge.leaderChangedAt = nowMs;
      challenge.hostReclaimedAt = null;
    }

    await saveCustomChallenge(challenge, nowMs);
    if (params.user.userId !== challenge.hostUserId) {
      await redis.zAdd(REDIS_KEYS.userChallengesJoined(params.user.userId), {
        member: challenge.id,
        score: challenge.createdAt,
      });
    }
    return {
      challenge,
      tookLead,
      leadChangedToChallenger,
      leaderChangedAt: challenge.leaderChangedAt ?? null,
    };
  });
}

export async function recordCustomChallengerFinish(params: {
  challengeId: string;
  user: Pick<PlayerProfile, 'userId' | 'username' | 'snoovatarUrl' | 'countryCode'>;
  timeMs: number | null;
  completed: boolean;
  accuracyPct: number;
  keyLog: KeyLogEntry[];
  nowMs?: number | undefined;
}): Promise<CustomChallenge | null> {
  const res = await recordCustomChallengerFinishWithMeta(params);
  return res.challenge;
}

const CHALLENGE_POST_TITLE_RE = /^u\/([A-Za-z0-9_-]+)\s+challenges\s+you:\s+(.+)$/i;
const CHALLENGE_ID_IN_TEXT_RE = /\bcc_[a-z0-9_]{6,40}\b/gi;

function normalizeUserId(raw: string | null | undefined): string {
  return (raw ?? '').trim().replace(/^t2_/i, '').toLowerCase();
}

type PostLike = {
  id: string;
  title?: string | undefined;
  authorId?: string | undefined;
  authorName?: string | undefined;
  subredditName?: string | undefined;
  createdAt?: Date | number | undefined;
  getPostData?: (() => Promise<Record<string, unknown> | undefined>) | undefined;
};

function parseRuleFromTitle(ruleText: string): CustomChallengeRuleId {
  const cleaned = ruleText.trim().toLowerCase();
  for (const r of CUSTOM_CHALLENGE_RULES) {
    if (
      cleaned === r.label.toLowerCase() ||
      cleaned.includes(r.label.toLowerCase()) ||
      cleaned.includes(r.id.toLowerCase())
    ) {
      return r.id;
    }
  }
  if (cleaned.includes('reverse')) return 'reverse';
  if (cleaned.includes('skip')) return 'skip';
  if (cleaned.includes('vowel')) return 'vowel-free';
  if (cleaned.includes('blackout')) return 'blackout';
  if (cleaned.includes('mirror')) return 'mirror';
  if (cleaned.includes('sudden')) return 'sudden-death';
  return 'classic';
}

function getPostCreatedMs(post: PostLike, fallbackMs: number): number {
  if (post.createdAt instanceof Date) {
    const ms = post.createdAt.getTime();
    if (Number.isFinite(ms) && ms > 0) return ms;
  } else if (typeof post.createdAt === 'number' && Number.isFinite(post.createdAt) && post.createdAt > 0) {
    return post.createdAt;
  }
  return fallbackMs;
}

async function extractChallengeIdFromPost(post: PostLike): Promise<string | null> {
  const barePostId = post.id.replace(/^t3_/, '');
  const t3PostId = `t3_${barePostId}`;
  const candidateKeys = Array.from(
    new Set([
      REDIS_KEYS.postCustomChallenge(post.id),
      REDIS_KEYS.postCustomChallenge(barePostId),
      REDIS_KEYS.postCustomChallenge(t3PostId),
    ])
  );

  for (const key of candidateKeys) {
    const mapped = await redis.get(key);
    if (mapped && mapped.trim()) return mapped.trim();
  }

  // Only invoke Devvit postData RPC if title looks like a challenge post or title is unavailable (mocks)
  const titleLooksLikeChallenge =
    !post.title ||
    CHALLENGE_POST_TITLE_RE.test(post.title) ||
    post.title.toLowerCase().includes('challenge');

  if (titleLooksLikeChallenge) {
    if (typeof post.getPostData === 'function') {
      try {
        const pd = await post.getPostData();
        if (pd && typeof pd['customChallengeId'] === 'string' && pd['customChallengeId'].trim()) {
          return pd['customChallengeId'].trim();
        }
      } catch {
        // Ignore postData lookup failures on non-app posts
      }
    }
    if (typeof reddit.getPostData === 'function') {
      try {
        const pd = await reddit.getPostData(t3PostId as `t3_${string}`);
        if (pd && typeof pd['customChallengeId'] === 'string' && pd['customChallengeId'].trim()) {
          return pd['customChallengeId'].trim();
        }
      } catch {
        // Ignore postData lookup failures on non-app posts
      }
    }
  }
  return null;
}

function buildArchivedChallengeFromPost(params: {
  challengeId: string;
  post: PostLike;
  subredditName: string;
  requestingUserId: string;
  requestingUsername: string;
  nowMs: number;
}): CustomChallenge | null {
  const titleMatch = params.post.title?.match(CHALLENGE_POST_TITLE_RE);
  const hostUsername =
    params.post.authorName?.trim() || titleMatch?.[1]?.trim() || '';
  if (!hostUsername) return null;

  const isRequestingUser =
    Boolean(params.requestingUsername) &&
    hostUsername.toLowerCase() === params.requestingUsername.toLowerCase();
  const hostUserId =
    params.post.authorId?.trim() ||
    (isRequestingUser && params.requestingUserId ? params.requestingUserId : '');
  if (!hostUserId) return null;

  const ruleId = parseRuleFromTitle(titleMatch?.[2] ?? '');
  const rule = getCustomChallengeRule(ruleId);
  const createdAt = getPostCreatedMs(params.post, params.nowMs - 86_400_000);
  const barePostId = params.post.id.replace(/^t3_/, '');
  const t3PostId = `t3_${barePostId}`;
  const closedAt = Math.min(params.nowMs, createdAt + 86_400_000);
  const dayKey = new Date(createdAt).toISOString().slice(0, 10);

  return {
    id: params.challengeId,
    joinCode: generateChallengeJoinCode(params.challengeId),
    postId: t3PostId,
    postUrl: buildRedditPostPermalink(params.subredditName, t3PostId),
    dayKey,
    hostUserId,
    hostUsername,
    hostSnoovatarUrl: null,
    hostCountryCode: 'US',
    mode: 'ghost',
    ruleId: rule.id,
    canonicalRuleId: rule.canonicalRuleId,
    explainerClipId: rule.explainerClipId,
    ruleLabel: rule.label,
    ruleDescription: rule.description,
    sequence: getCustomChallengeSequence(rule.id),
    limitMs: rule.limitMs,
    clickOnly: rule.clickOnly,
    suddenDeath: rule.suddenDeath,
    blackoutImmediate: rule.blackoutImmediate,
    mirrored: rule.mirrored,
    playerLimit: null,
    durationMs: 24 * 3_600_000,
    approveJoiners: false,
    createdAt,
    expiresAt: closedAt,
    closedAt,
    quotaCounted: true,
    status: 'closed',
    hostTimeMs: null,
    hostGhost: null,
    hostLastActiveAt: createdAt,
    participants: {
      [hostUserId]: {
        userId: hostUserId,
        username: hostUsername,
        snoovatarUrl: null,
        countryCode: 'US',
        status: 'approved',
        requestedAt: createdAt,
      },
    },
    entries: [],
    liveInviteRoomByUser: {},
  };
}

/**
 * One-time non-destructive backfill (v2) that rebuilds `custom:made:{userId}` and
 * `custom:joined:{userId}` from:
 *  1. `custom:all` global index
 *  2. Recent subreddit posts (`post:{id}:customChallengeId`, `postData`, and challenge post titles)
 *  3. Requesting user's posts (`sort: 'new', timeframe: 'all'`) and comments (`cc_*` references)
 * Reconstructs archived Finished records for past Reddit challenge posts whose short v0.0.14–v0.0.17
 * Redis TTL already expired. Never deletes any challenge or user data.
 */
export async function backfillLegacyCustomChallenges(options?: {
  subredditName?: string | undefined;
  userId?: string | undefined;
  username?: string | undefined;
  seedChallengeIds?: readonly string[] | undefined;
  force?: boolean | undefined;
  nowMs?: number | undefined;
}): Promise<{ scanned: number; indexed: number; reconstructed: number; alreadyRan: boolean }> {
  const nowMs = options?.nowMs ?? Date.now();
  const force = Boolean(options?.force);
  const sub = options?.subredditName?.trim() || context.subredditName?.trim() || '';
  const userId = options?.userId?.trim() || '';
  const username = options?.username?.trim() || '';
  const seedIds = options?.seedChallengeIds ?? [];

  const [globalDone, userDone] = await Promise.all([
    redis.get(REDIS_KEYS.customChallengesBackfillDone),
    userId ? redis.get(REDIS_KEYS.customChallengesUserBackfillDone(userId)) : Promise.resolve('1'),
  ]);

  if (!force && Boolean(globalDone) && (!userId || Boolean(userDone)) && seedIds.length === 0) {
    return { scanned: 0, indexed: 0, reconstructed: 0, alreadyRan: true };
  }

  const candidatePostByChallengeId = new Map<string, PostLike | null>();
  for (const id of seedIds) {
    if (id && id.trim()) candidatePostByChallengeId.set(id.trim(), null);
  }

  // 1. Include any already-indexed IDs from global custom:all
  try {
    const knownRows = await redis.zRange(REDIS_KEYS.allCustomChallenges, 0, -1, { by: 'rank' });
    for (const row of knownRows) {
      if (row.member && !candidatePostByChallengeId.has(row.member)) {
        candidatePostByChallengeId.set(row.member, null);
      }
    }
  } catch {
    // Non-fatal
  }

  const discoveredPostsById = new Map<string, PostLike>();
  let globalScanSucceeded = Boolean(globalDone);
  let userScanSucceeded = Boolean(userDone);

  // 2. Scan recent subreddit posts
  if ((!globalDone || force) && sub) {
    try {
      const listing = reddit.getNewPosts?.({ subredditName: sub, limit: 100, pageSize: 100 });
      const posts = listing ? await listing.all() : [];
      for (const post of posts) {
        if (post?.id) discoveredPostsById.set(post.id, post as PostLike);
      }
      globalScanSucceeded = true;
    } catch {
      // Leave globalScanSucceeded false so a later call can retry safely
    }
  }

  // 3. Scan the requesting user's posts (sort: new, timeframe: all) and recent comments
  if (userId && username && (!userDone || force)) {
    try {
      const listing = reddit.getPostsByUser?.({
        username,
        sort: 'new',
        timeframe: 'all',
        limit: 100,
        pageSize: 100,
      });
      const posts = listing ? await listing.all() : [];
      for (const post of posts) {
        if (!post?.id) continue;
        if (
          sub &&
          'subredditName' in post &&
          typeof post.subredditName === 'string' &&
          post.subredditName.toLowerCase() !== sub.toLowerCase()
        ) {
          continue;
        }
        discoveredPostsById.set(post.id, post as PostLike);
      }
      userScanSucceeded = true;
    } catch {
      // Leave userScanSucceeded false so a later call can retry safely
    }

    // Also scan recent comments by the user for any cc_... IDs shared in comments
    try {
      const commentListing = reddit.getCommentsByUser?.({
        username,
        sort: 'new',
        timeframe: 'all',
        limit: 100,
        pageSize: 100,
      });
      const comments = commentListing ? await commentListing.all() : [];
      for (const cm of comments) {
        const body = typeof cm?.body === 'string' ? cm.body : '';
        if (!body) continue;
        const matches = body.match(CHALLENGE_ID_IN_TEXT_RE);
        if (matches) {
          for (const cid of matches) {
            if (!candidatePostByChallengeId.has(cid)) {
              candidatePostByChallengeId.set(cid, null);
            }
          }
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // Inspect discovered posts in parallel batches of 10 to stay fast and avoid timeouts
  const postList = Array.from(discoveredPostsById.values());
  const BATCH_SIZE = 10;
  for (let i = 0; i < postList.length; i += BATCH_SIZE) {
    const batch = postList.slice(i, i + BATCH_SIZE);
    const extracted = await Promise.all(
      batch.map(async (post) => ({
        post,
        challengeId: await extractChallengeIdFromPost(post),
      }))
    );
    for (const { post, challengeId } of extracted) {
      if (challengeId) {
        candidatePostByChallengeId.set(challengeId, post);
      } else if (post.title && CHALLENGE_POST_TITLE_RE.test(post.title)) {
        // Legacy challenge post whose Redis post mapping expired — derive deterministic archive ID
        const barePostId = post.id.replace(/^t3_/, '');
        const archiveId = `cc_post_${barePostId}`;
        if (!candidatePostByChallengeId.has(archiveId)) {
          candidatePostByChallengeId.set(archiveId, post);
        }
      }
    }
  }

  let indexed = 0;
  let reconstructed = 0;
  for (const [challengeId, discoveredPost] of candidatePostByChallengeId.entries()) {
    let challenge = await getCustomChallenge(challengeId);

    // If the Redis record already expired under v0.0.14–v0.0.17 short TTL, reconstruct an archived Finished entry
    if (!challenge && discoveredPost && sub) {
      const archived = buildArchivedChallengeFromPost({
        challengeId,
        post: discoveredPost,
        subredditName: sub,
        requestingUserId: userId,
        requestingUsername: username,
        nowMs,
      });
      if (archived) {
        challenge = archived;
        await saveCustomChallenge(challenge, nowMs);
        const barePostId = discoveredPost.id.replace(/^t3_/, '');
        const exp = new Date(nowMs + FINISHED_CHALLENGE_TTL_SEC * 1000);
        await Promise.all([
          redis.set(REDIS_KEYS.postCustomChallenge(discoveredPost.id), challenge.id, { expiration: exp }),
          redis.set(REDIS_KEYS.postCustomChallenge(barePostId), challenge.id, { expiration: exp }),
        ]).catch(() => undefined);
        reconstructed++;
        indexed++;
        continue;
      }
    }

    if (!challenge) continue;

    // Non-destructively backfill missing postId/postUrl/joinCode mappings if discovered
    let needsMetadataSave = false;
    if (discoveredPost?.id && !challenge.postId) {
      challenge.postId = discoveredPost.id;
      needsMetadataSave = true;
    }
    if (discoveredPost?.id && !challenge.postUrl && sub) {
      challenge.postUrl = buildRedditPostPermalink(sub, discoveredPost.id);
      needsMetadataSave = true;
    }

    if (needsMetadataSave) {
      await saveCustomChallenge(challenge, nowMs);
    } else {
      await indexChallengeForParticipants(challenge);
      const code = challenge.joinCode || generateChallengeJoinCode(challenge.id);
      const codeKey = REDIS_KEYS.customJoinCode(code);
      const existingCodeTarget = await redis.get(codeKey);
      if (!existingCodeTarget) {
        const ttlSec = computeChallengeTtlSec(challenge, nowMs);
        await redis
          .set(
            codeKey,
            challenge.id,
            ttlSec !== null ? { expiration: new Date(nowMs + ttlSec * 1000) } : undefined
          )
          .catch(() => undefined);
      }
    }

    // Also ensure requesting user's made index includes challenges matching their username even if userId format differed
    if (
      userId &&
      username &&
      challenge.hostUsername.toLowerCase() === username.toLowerCase() &&
      challenge.hostUserId !== userId
    ) {
      const score = Number.isFinite(challenge.createdAt) ? challenge.createdAt : nowMs;
      await redis
        .zAdd(REDIS_KEYS.userChallengesMade(userId), { member: challenge.id, score })
        .catch(() => undefined);
    }

    indexed++;
  }

  const markerOps: Promise<unknown>[] = [];
  if (globalScanSucceeded && (!globalDone || force)) {
    markerOps.push(redis.set(REDIS_KEYS.customChallengesBackfillDone, String(nowMs)));
  }
  if (userId && userScanSucceeded && (!userDone || force)) {
    markerOps.push(redis.set(REDIS_KEYS.customChallengesUserBackfillDone(userId), String(nowMs)));
  }
  if (markerOps.length > 0) {
    await Promise.all(markerOps);
  }

  console.log('[customChallenge:backfill]', {
    sub,
    userId: userId || null,
    postsDiscovered: postList.length,
    candidates: candidatePostByChallengeId.size,
    indexed,
    reconstructed,
  });

  return {
    scanned: candidatePostByChallengeId.size,
    indexed,
    reconstructed,
    alreadyRan: false,
  };
}

export async function getMyChallenges(
  userId: string,
  nowMs: number = Date.now(),
  options?: {
    subredditName?: string | undefined;
    username?: string | undefined;
  }
): Promise<MyChallengesResponse> {
  // Run safe one-time backfill for legacy pre-v0.0.18 challenges before reading user indexes
  await backfillLegacyCustomChallenges({
    subredditName: options?.subredditName ?? context.subredditName,
    userId,
    username: options?.username,
    nowMs,
  }).catch(() => undefined);

  const madeKey = REDIS_KEYS.userChallengesMade(userId);
  const joinedKey = REDIS_KEYS.userChallengesJoined(userId);
  const bareUserId = userId.replace(/^t2_/i, '');
  const altMadeKey = bareUserId !== userId ? REDIS_KEYS.userChallengesMade(bareUserId) : null;
  const altJoinedKey = bareUserId !== userId ? REDIS_KEYS.userChallengesJoined(bareUserId) : null;

  const [madeRows, joinedRows, altMadeRows, altJoinedRows] = await Promise.all([
    redis.zRange(madeKey, 0, 99, { by: 'rank', reverse: true }),
    redis.zRange(joinedKey, 0, 99, { by: 'rank', reverse: true }),
    altMadeKey ? redis.zRange(altMadeKey, 0, 99, { by: 'rank', reverse: true }) : Promise.resolve([]),
    altJoinedKey ? redis.zRange(altJoinedKey, 0, 99, { by: 'rank', reverse: true }) : Promise.resolve([]),
  ]);

  const madeSet = new Set([...madeRows, ...altMadeRows].map((r) => r.member));
  const joinedSet = new Set([...joinedRows, ...altJoinedRows].map((r) => r.member));
  const allIds = Array.from(new Set([...madeSet, ...joinedSet]));

  const active: MyChallengeSummary[] = [];
  const joined: MyChallengeSummary[] = [];
  const finished: MyChallengeSummary[] = [];
  const staleMadeIds: string[] = [];
  const staleJoinedIds: string[] = [];
  const viewerNormId = normalizeUserId(userId);
  const viewerNameLower = options?.username?.trim().toLowerCase() ?? '';

  for (const id of allIds) {
    const challenge = await getCustomChallenge(id);
    if (!challenge) {
      if (madeSet.has(id)) staleMadeIds.push(id);
      if (joinedSet.has(id)) staleJoinedIds.push(id);
      continue;
    }

    if (
      challenge.status === 'awaiting-host' &&
      challenge.hostTimeMs === null &&
      challenge.entries.length === 0 &&
      !challenge.editedAt &&
      !challenge.quotaCounted
    ) {
      continue;
    }

    await applyLiveHostAbsenceFallbackIfNeeded(challenge, nowMs);

    const isHost =
      challenge.hostUserId === userId ||
      normalizeUserId(challenge.hostUserId) === viewerNormId ||
      (Boolean(viewerNameLower) && challenge.hostUsername.toLowerCase() === viewerNameLower);

    const view = buildCustomChallengeView({
      challenge,
      viewerUserId: isHost ? challenge.hostUserId : userId,
      remainingDailyQuota: CUSTOM_CHALLENGE_DAILY_LIMIT,
      nowMs,
    });

    const participant =
      challenge.participants[userId] ??
      Object.values(challenge.participants).find(
        (p) =>
          normalizeUserId(p.userId) === viewerNormId ||
          (Boolean(viewerNameLower) && p.username.toLowerCase() === viewerNameLower)
      );
    const hasEntry = challenge.entries.some(
      (e) =>
        normalizeUserId(e.userId) === viewerNormId ||
        (Boolean(viewerNameLower) && e.username.toLowerCase() === viewerNameLower)
    );
    if (!isHost && participant?.status !== 'approved' && !hasEntry) {
      continue;
    }

    const completedEntries = view.standings.filter((e) => e.completed && e.bestTimeMs !== null);
    const leader = completedEntries[0] ?? null;
    const myIdx = completedEntries.findIndex(
      (e) =>
        normalizeUserId(e.userId) === viewerNormId ||
        (Boolean(viewerNameLower) && e.username.toLowerCase() === viewerNameLower)
    );
    const myEntry = myIdx >= 0 ? completedEntries[myIdx] : null;
    const isFinished = view.isExpired || challenge.status === 'closed';

    const summary: MyChallengeSummary = {
      challengeId: challenge.id,
      joinCode: challenge.joinCode || generateChallengeJoinCode(challenge.id),
      title: view.title,
      ruleLabel: challenge.ruleLabel,
      mode: challenge.mode,
      status: challenge.status,
      hostUserId: challenge.hostUserId,
      hostUsername: challenge.hostUsername,
      hostTimeMs: challenge.hostTimeMs,
      postId: challenge.postId ?? null,
      postUrl: challenge.postUrl ?? null,
      createdAt: challenge.createdAt,
      editedAt: challenge.editedAt ?? null,
      rulesChangedResetAt: challenge.rulesChangedResetAt ?? null,
      customDescription: challenge.customDescription ?? null,
      expiresAt: challenge.expiresAt,
      closedAt: challenge.closedAt ?? (view.isExpired ? challenge.expiresAt : null),
      timeLeftLabel: view.timeLeftLabel,
      joinedCount: view.joinedCount,
      playerLimit: challenge.playerLimit,
      slotsLabel: view.slotsLabel,
      leaderUsername: leader?.username ?? null,
      leaderTimeMs: leader?.bestTimeMs ?? null,
      winnerUsername: isFinished ? (leader?.username ?? null) : null,
      winnerTimeMs: isFinished ? (leader?.bestTimeMs ?? null) : null,
      myTimeMs: myEntry?.bestTimeMs ?? null,
      myRank: myIdx >= 0 ? myIdx + 1 : null,
      totalFinished: completedEntries.length,
      isActive: !isFinished,
      viewerIsHost: isHost,
      topStandings: completedEntries.slice(0, 3).map((e, idx) => ({
        rank: idx + 1,
        username: e.username,
        bestTimeMs: e.bestTimeMs,
        completed: e.completed,
        updatedAt: e.updatedAt,
      })),
    };

    if (isFinished) {
      finished.push(summary);
    } else if (isHost) {
      active.push(summary);
    } else {
      joined.push(summary);
    }
  }

  if (staleMadeIds.length > 0) {
    await redis.zRem(madeKey, staleMadeIds).catch(() => undefined);
  }
  if (staleJoinedIds.length > 0) {
    await redis.zRem(joinedKey, staleJoinedIds).catch(() => undefined);
  }

  active.sort((a, b) => b.createdAt - a.createdAt);
  joined.sort((a, b) => b.createdAt - a.createdAt);
  finished.sort(
    (a, b) =>
      (b.closedAt ?? b.expiresAt ?? b.createdAt) - (a.closedAt ?? a.expiresAt ?? a.createdAt)
  );

  return {
    active,
    joined,
    finished,
  };
}
