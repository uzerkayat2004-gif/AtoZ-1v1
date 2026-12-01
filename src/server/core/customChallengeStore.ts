import { redis } from '@devvit/web/server';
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
const NO_LIMIT_TTL_SEC = 31 * 24 * 3600;

export async function getRemainingCustomChallengeQuota(
  userId: string,
  dayKey: string
): Promise<number> {
  const raw = await redis.get(REDIS_KEYS.customCreatedCount(dayKey, userId));
  const used = raw ? Number.parseInt(raw, 10) : 0;
  return Math.max(0, CUSTOM_CHALLENGE_DAILY_LIMIT - (Number.isFinite(used) ? used : 0));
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
  const countKey = REDIS_KEYS.customCreatedCount(params.dayKey, params.host.userId);
  const currentRaw = await redis.get(countKey);
  const currentCount = currentRaw ? Number.parseInt(currentRaw, 10) : 0;
  if (Number.isFinite(currentCount) && currentCount >= CUSTOM_CHALLENGE_DAILY_LIMIT) {
    return {
      ok: false,
      error: `Daily limit reached (${CUSTOM_CHALLENGE_DAILY_LIMIT}/${CUSTOM_CHALLENGE_DAILY_LIMIT} custom challenges today).`,
    };
  }

  const nextCount = await redis.incrBy(countKey, 1);
  if (nextCount === 1) {
    await redis.expire(countKey, 48 * 3600);
  }
  if (nextCount > CUSTOM_CHALLENGE_DAILY_LIMIT) {
    return {
      ok: false,
      error: `Daily limit reached (${CUSTOM_CHALLENGE_DAILY_LIMIT}/${CUSTOM_CHALLENGE_DAILY_LIMIT} custom challenges today).`,
    };
  }

  const rule = getCustomChallengeRule(params.ruleId);
  const sequence = getCustomChallengeSequence(params.ruleId);
  const id = createRandomId('cc');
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

  await saveCustomChallenge(challenge, nowMs);

  return {
    ok: true,
    challenge,
    remainingDailyQuota: Math.max(0, CUSTOM_CHALLENGE_DAILY_LIMIT - nextCount),
  };
}

function normalizeLoadedChallenge(raw: CustomChallenge): CustomChallenge {
  const rule = getCustomChallengeRule(raw.ruleId);
  return {
    ...raw,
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

export async function saveCustomChallenge(
  challenge: CustomChallenge,
  nowMs: number = Date.now()
): Promise<void> {
  const ttlSec =
    challenge.expiresAt !== null
      ? Math.max(86400, Math.ceil((challenge.expiresAt - nowMs) / 1000) + 86400)
      : NO_LIMIT_TTL_SEC;
  await redis.set(REDIS_KEYS.customChallenge(challenge.id), JSON.stringify(challenge), {
    expiration: new Date(nowMs + ttlSec * 1000),
  });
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
  nowMs?: number | undefined;
}): Promise<CustomChallenge | null> {
  const challenge = await getCustomChallenge(params.challengeId);
  if (!challenge || challenge.hostUserId !== params.hostProfile.userId) {
    return null;
  }
  const nowMs = params.nowMs ?? Date.now();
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
  if (challenge.status === 'awaiting-host') {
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

  await saveCustomChallenge(challenge, nowMs);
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
    }
  }

  await saveCustomChallenge(challenge, nowMs);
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
      }
    }
  } else {
    participant.status = 'declined';
  }

  await saveCustomChallenge(challenge, nowMs);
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
  return challenge;
}
