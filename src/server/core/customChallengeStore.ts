import { context, reddit, redis } from '@devvit/web/server';
import {
  CUSTOM_CHALLENGE_DAILY_LIMIT,
  CUSTOM_CHALLENGE_LIVE_HOST_TIMEOUT_MS,
  buildCustomChallengeView,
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
const NO_LIMIT_TTL_SEC = 31 * 24 * 3600;
const CHALLENGE_LIMIT_TTL_SEC = 48 * 3600;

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

function computeChallengeTtlSec(challenge: CustomChallenge, nowMs: number): number {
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
  return NO_LIMIT_TTL_SEC;
}

export async function createCustomChallenge(params: {
  host: Pick<PlayerProfile, 'userId' | 'username' | 'snoovatarUrl' | 'countryCode'>;
  dayKey: string;
  mode: CustomChallengeMode;
  ruleId: CustomChallengeRuleId;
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
  const sequence = getCustomChallengeSequence(params.ruleId);
  const id = createRandomId('cc');
  const joinCode = await generateUniqueJoinCode(id);
  const expiresAt = params.durationMs !== null ? nowMs + params.durationMs : null;

  let hostTimeMs: number | null = null;
  let hostGhost: GhostRun | null = null;
  let initialStatus: CustomChallenge['status'] = 'awaiting-host';
  const initialEntries: CustomChallengeEntry[] = [];

  if (params.usePbGhost && !params.skipGhost) {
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
    sequence,
    limitMs: rule.limitMs,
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
  const expiration = new Date(nowMs + ttlSec * 1000);
  const ops: Promise<unknown>[] = [
    redis.set(REDIS_KEYS.customChallenge(challenge.id), JSON.stringify(challenge), {
      expiration,
    }),
    redis.set(REDIS_KEYS.customJoinCode(joinCode), challenge.id, {
      expiration,
    }),
  ];
  if (challenge.postId) {
    ops.push(
      redis.set(REDIS_KEYS.challengePost(challenge.id), challenge.postId, {
        expiration,
      })
    );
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
  const challenge = await getCustomChallenge(params.id);
  if (!challenge) return null;
  const nowMs = params.nowMs ?? Date.now();
  if (params.viewerUserId && params.viewerUserId === challenge.hostUserId) {
    challenge.hostLastActiveAt = nowMs;
    await saveCustomChallenge(challenge, nowMs);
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

export async function closeCustomChallenge(params: {
  challengeId: string;
  hostUserId: string;
  nowMs?: number | undefined;
}): Promise<{ ok: true; challenge: CustomChallenge } | { ok: false; error: string }> {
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
}

export async function startLiveCustomChallenge(params: {
  challengeId: string;
  hostUserId: string;
  nowMs?: number | undefined;
}): Promise<{ ok: true; challenge: CustomChallenge } | { ok: false; error: string }> {
  const challenge = await getCustomChallenge(params.challengeId);
  if (!challenge) return { ok: false, error: 'Challenge not found.' };
  if (challenge.hostUserId !== params.hostUserId) {
    return { ok: false, error: 'Only the host can start the Live race.' };
  }
  if (challenge.mode !== 'live') {
    return { ok: false, error: 'This is a Ghost challenge — joiners race anytime.' };
  }
  if (challenge.status === 'closed') {
    return { ok: false, error: 'This challenge is already closed.' };
  }
  const nowMs = params.nowMs ?? Date.now();
  challenge.status = 'live-racing';
  challenge.liveStartedAt = nowMs;
  challenge.hostLastActiveAt = nowMs;
  await saveCustomChallenge(challenge, nowMs);
  return { ok: true, challenge };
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
  const key = REDIS_KEYS.customRace(raceId);
  const raw = await redis.get(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredCustomRaceToken;
    if (parsed.used || parsed.userId !== userId) return null;
    await redis.set(key, JSON.stringify({ ...parsed, used: true }), {
      expiration: new Date(Date.now() + 60_000),
    });
    return parsed;
  } catch {
    return null;
  }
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
  const challenge = await getCustomChallenge(params.challengeId);
  if (!challenge || challenge.hostUserId !== params.hostProfile.userId) {
    return null;
  }
  const nowMs = params.nowMs ?? Date.now();
  const effectiveDayKey = params.dayKey ?? challenge.dayKey;
  const wasAwaitingHost = challenge.status === 'awaiting-host';

  if (wasAwaitingHost && !challenge.quotaCounted) {
    const used = await readDailyChallengeUsedCount(challenge.hostUserId, effectiveDayKey);
    if (used >= CUSTOM_CHALLENGE_DAILY_LIMIT) {
      return null;
    }
  }

  const offsetsMs = extractOffsetsFromKeyLog(params.keyLog);
  const safeOffsets =
    offsetsMs.length === challenge.sequence.length
      ? offsetsMs
      : buildBotGhostOffsets(Math.max(PAR_MS.classic, params.timeMs), challenge.sequence.length);

  // Save/update personal-best ghost for this rule ONLY if strictly faster
  await saveUserRulePbGhostIfFaster({
    userId: params.hostProfile.userId,
    username: params.hostProfile.username,
    snoovatarUrl: params.hostProfile.snoovatarUrl,
    ruleId: challenge.canonicalRuleId,
    timeMs: params.timeMs,
    offsetsMs: safeOffsets,
    nowMs,
  }).catch(() => undefined);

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

  // Save first, then consume quota once and index under host's My Challenges.
  await saveCustomChallenge(challenge, nowMs);

  if (!challenge.quotaCounted) {
    const quotaRes = await consumeChallengeDailyQuotaOnce(challenge, effectiveDayKey);
    if (!quotaRes.ok) {
      challenge.status = 'awaiting-host';
      await saveCustomChallenge(challenge, nowMs);
      return null;
    }
    await saveCustomChallenge(challenge, nowMs);
  }

  await redis.zAdd(REDIS_KEYS.userChallengesMade(challenge.hostUserId), {
    member: challenge.id,
    score: challenge.createdAt,
  });

  return challenge;
}

export async function joinOrRequestCustomChallenge(params: {
  challengeId: string;
  user: Pick<PlayerProfile, 'userId' | 'username' | 'snoovatarUrl' | 'countryCode'>;
  nowMs?: number | undefined;
}): Promise<
  { ok: true; challenge: CustomChallenge; status: 'approved' | 'pending' } | { ok: false; error: string }
> {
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

  const existing = challenge.participants[params.user.userId];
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
  if (challenge.playerLimit !== null && newJoinedCount >= challenge.playerLimit) {
    if (challenge.mode === 'live' && challenge.status === 'open') {
      challenge.status = 'live-racing';
      challenge.liveStartedAt = nowMs;
    } else if (challenge.mode === 'ghost') {
      challenge.status = 'closed';
      challenge.closedAt = nowMs;
    }
  }

  await saveCustomChallenge(challenge, nowMs);
  if (nextStatus === 'approved' && params.user.userId !== challenge.hostUserId) {
    await redis.zAdd(REDIS_KEYS.userChallengesJoined(params.user.userId), {
      member: challenge.id,
      score: challenge.createdAt,
    });
  }
  return { ok: true, challenge, status: nextStatus };
}

export async function decideCustomChallengeParticipant(params: {
  challengeId: string;
  hostUserId: string;
  targetUserId: string;
  decision: 'approve' | 'decline';
  nowMs?: number | undefined;
}): Promise<{ ok: true; challenge: CustomChallenge } | { ok: false; error: string }> {
  const challenge = await getCustomChallenge(params.challengeId);
  if (!challenge) return { ok: false, error: 'Challenge not found.' };
  if (challenge.hostUserId !== params.hostUserId) {
    return { ok: false, error: 'Only the host can approve or decline joiners.' };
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
    if (challenge.playerLimit !== null && joinedCount + 1 >= challenge.playerLimit) {
      if (challenge.mode === 'live' && challenge.status === 'open') {
        challenge.status = 'live-racing';
        challenge.liveStartedAt = nowMs;
      } else if (challenge.mode === 'ghost') {
        challenge.status = 'closed';
        challenge.closedAt = nowMs;
      }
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
  const challenge = await getCustomChallenge(params.challengeId);
  if (!challenge) return null;
  const nowMs = params.nowMs ?? Date.now();

  if (params.completed && params.timeMs !== null) {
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

  if (params.completed && params.timeMs !== null) {
    if (!keepCompleted || keepBestTime === null || params.timeMs < keepBestTime) {
      keepBestTime = params.timeMs;
      keepCompleted = true;
      keepBeatHost = beatHost;
      keepAcc = params.accuracyPct;
      keepKeyLog = params.keyLog;
    }
  } else if (!existing) {
    keepCompleted = false;
    keepBestTime = null;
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
    updatedAt: nowMs,
    keyLog: keepKeyLog,
  };

  if (existingIdx >= 0) {
    challenge.entries[existingIdx] = nextEntry;
  } else {
    challenge.entries.push(nextEntry);
  }

  await saveCustomChallenge(challenge, nowMs);
  if (params.user.userId !== challenge.hostUserId) {
    await redis.zAdd(REDIS_KEYS.userChallengesJoined(params.user.userId), {
      member: challenge.id,
      score: challenge.createdAt,
    });
  }
  return challenge;
}

async function extractChallengeIdFromPost(post: {
  id: string;
  getPostData?: (() => Promise<Record<string, unknown> | undefined>) | undefined;
}): Promise<string | null> {
  const barePostId = post.id.replace(/^t3_/, '');
  const mapped =
    (await redis.get(REDIS_KEYS.postCustomChallenge(post.id))) ??
    (barePostId !== post.id ? await redis.get(REDIS_KEYS.postCustomChallenge(barePostId)) : null);
  if (mapped) return mapped;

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
  return null;
}

/**
 * One-time non-destructive backfill that rebuilds `custom:made:{userId}` and
 * `custom:joined:{userId}` from existing pre-v0.0.18 `custom:challenge:{id}` records
 * discovered via `custom:all`, subreddit posts (`post:{postId}:customChallengeId` & postData),
 * and user posts. Never deletes any challenge or user data.
 */
export async function backfillLegacyCustomChallenges(options?: {
  subredditName?: string | undefined;
  userId?: string | undefined;
  username?: string | undefined;
  seedChallengeIds?: readonly string[] | undefined;
  force?: boolean | undefined;
  nowMs?: number | undefined;
}): Promise<{ scanned: number; indexed: number; alreadyRan: boolean }> {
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
    return { scanned: 0, indexed: 0, alreadyRan: true };
  }

  const candidatePostByChallengeId = new Map<string, string | null>();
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

  let globalScanSucceeded = Boolean(globalDone);
  let userScanSucceeded = Boolean(userDone);

  // 2. Scan recent subreddit posts to discover pre-v0.0.18 challenge posts
  if ((!globalDone || force) && sub) {
    try {
      const listing = reddit.getNewPosts?.({ subredditName: sub, limit: 100 });
      const posts = listing ? await listing.all() : [];
      for (const post of posts) {
        if (!post?.id) continue;
        const challengeId = await extractChallengeIdFromPost(post);
        if (challengeId) {
          candidatePostByChallengeId.set(challengeId, post.id);
        }
      }
      globalScanSucceeded = true;
    } catch {
      // Leave globalScanSucceeded false so a later call can retry safely
    }
  }

  // 3. Scan the requesting user's recent posts (covers cases where subreddit has >100 posts)
  if (userId && username && (!userDone || force)) {
    try {
      const listing = reddit.getPostsByUser?.({ username, limit: 100 });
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
        const challengeId = await extractChallengeIdFromPost(post);
        if (challengeId) {
          candidatePostByChallengeId.set(challengeId, post.id);
        }
      }
      userScanSucceeded = true;
    } catch {
      // Leave userScanSucceeded false so a later call can retry safely
    }
  }

  let indexed = 0;
  for (const [challengeId, discoveredPostId] of candidatePostByChallengeId.entries()) {
    const challenge = await getCustomChallenge(challengeId);
    if (!challenge) continue;

    // Non-destructively backfill missing postId/postUrl/joinCode mappings if discovered
    let needsMetadataSave = false;
    if (discoveredPostId && !challenge.postId) {
      challenge.postId = discoveredPostId;
      needsMetadataSave = true;
    }
    if (discoveredPostId && !challenge.postUrl && sub) {
      challenge.postUrl = buildRedditPostPermalink(sub, discoveredPostId);
      needsMetadataSave = true;
    }

    if (needsMetadataSave) {
      await saveCustomChallenge(challenge, nowMs);
    } else {
      await indexChallengeForParticipants(challenge);
      // Ensure joinCode lookup exists for pre-v0.0.18 challenges without mutating the record
      const code = challenge.joinCode || generateChallengeJoinCode(challenge.id);
      const codeKey = REDIS_KEYS.customJoinCode(code);
      const existingCodeTarget = await redis.get(codeKey);
      if (!existingCodeTarget) {
        const ttlSec = computeChallengeTtlSec(challenge, nowMs);
        await redis
          .set(codeKey, challenge.id, { expiration: new Date(nowMs + ttlSec * 1000) })
          .catch(() => undefined);
      }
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

  return {
    scanned: candidatePostByChallengeId.size,
    indexed,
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

  const [madeRows, joinedRows] = await Promise.all([
    redis.zRange(madeKey, 0, 99, { by: 'rank', reverse: true }),
    redis.zRange(joinedKey, 0, 99, { by: 'rank', reverse: true }),
  ]);

  const madeSet = new Set(madeRows.map((r) => r.member));
  const joinedSet = new Set(joinedRows.map((r) => r.member));
  const allIds = Array.from(new Set([...madeSet, ...joinedSet]));

  const active: MyChallengeSummary[] = [];
  const joined: MyChallengeSummary[] = [];
  const finished: MyChallengeSummary[] = [];
  const staleMadeIds: string[] = [];
  const staleJoinedIds: string[] = [];

  for (const id of allIds) {
    const challenge = await getCustomChallenge(id);
    if (!challenge) {
      if (madeSet.has(id)) staleMadeIds.push(id);
      if (joinedSet.has(id)) staleJoinedIds.push(id);
      continue;
    }

    if (challenge.status === 'awaiting-host') {
      continue;
    }

    await applyLiveHostAbsenceFallbackIfNeeded(challenge, nowMs);

    const view = buildCustomChallengeView({
      challenge,
      viewerUserId: userId,
      remainingDailyQuota: CUSTOM_CHALLENGE_DAILY_LIMIT,
      nowMs,
    });

    const isHost = challenge.hostUserId === userId;
    const participant = challenge.participants[userId];
    if (!isHost && participant?.status !== 'approved') {
      continue;
    }

    const completedEntries = view.standings.filter((e) => e.completed && e.bestTimeMs !== null);
    const leader = completedEntries[0] ?? null;
    const myIdx = completedEntries.findIndex((e) => e.userId === userId);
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
